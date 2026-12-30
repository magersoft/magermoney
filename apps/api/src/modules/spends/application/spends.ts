import { Addend } from '../../../shared/addend.js';
import { randomUUID } from 'node:crypto';
import { Decimal, Money, RateTable, type CurrencyLookup } from '@magermoney/domain';
import type {
  CreateSpendInput,
  SpendDto,
  SpendSeen,
  SpendsFromBalanceInput,
  UpdateSpendInput,
} from '@magermoney/contracts';
import { ok, err, type Result } from 'neverthrow';
import type { Repos } from '../../../app.js';
import type { WriteDeps } from '../../../shared/idempotency/once.js';
import {
  ConflictError,
  NotFoundError,
  ValidationError,
  type AppError,
} from '../../../shared/errors/http.js';
import type { AccountRow } from '../../accounts/application/account-repository.js';
import { toAccountDto } from '../../accounts/application/dto.js';
import { enterCurrency } from '../../currencies/application/enter-currency.js';
import { ratesOn } from '../../snapshots/application/freeze.js';
import { reconcile } from './reconcile.js';
import type { Spend } from './spend-repository.js';

type Deps = WriteDeps & { registry: CurrencyLookup };
type Answer<T> = Promise<Result<T, AppError>>;
type Ref = { id: string; version: string } | null | undefined;
const same = (a: Ref, b: Ref) => a?.id === b?.id && a?.version === b?.version;

function changed(account: AccountRow, seen: SpendSeen | undefined, queued = false) {
  if (!seen) return new ValidationError('The balances shown are required', 'spend_seen_required');
  if (!same(seen.stated, account.stated) || (!queued && !same(seen.current, account.current)))
    return new ConflictError('spend_balance_changed', 'The balance has changed', {
      current: { ...toAccountDto(account) },
    });
  return null;
}

type Price = Omit<Spend, 'budgetAmount' | 'accountAmount'>;
// READ COMMITTED can see a later rate on the next query. A distribution
// prices all rows together, with no lookup for a single currency.
function ratesFor(registry: CurrencyLookup, repos: Repos, user: string, day: string) {
  let table: RateTable | undefined;
  return async () =>
    (table ??= new RateTable(day, await ratesOn(repos.rates, user, day), registry));
}

async function price(
  registry: CurrencyLookup,
  repos: Repos,
  user: string,
  account: AccountRow,
  input: Price,
  old?: Spend,
  rates = ratesFor(registry, repos, user, input.spentOn),
): Answer<Spend> {
  const { currency, amount, budgetId, spentOn } = input;
  const budget = budgetId ? await repos.budgets.findById(user, budgetId) : null;
  if (budgetId && !budget) return err(new NotFoundError('budget'));
  if (
    budget &&
    (old?.budgetId !== budgetId || old.spentOn !== spentOn) &&
    (spentOn < budget.activeFrom || (budget.activeTo && spentOn > budget.activeTo))
  )
    return err(new ValidationError('Budget inactive on this day', 'budget_inactive'));
  const cur = registry.get(currency);
  if (cur.isErr()) return err(cur.error);
  const money = Money.of(amount, cur.value);
  const samePrice =
    old &&
    new Decimal(old.amount).eq(amount) &&
    old.currency === currency &&
    old.spentOn === spentOn;
  const convert = async (to: string) =>
    to === currency
      ? ok(money.toString())
      : (await rates()).convert(money, to).map((value) => value.round().toString());
  const inAccount = samePrice ? ok(old.accountAmount) : await convert(account.currency);
  if (inAccount.isErr()) return err(inAccount.error);
  const inBudget = !budget
    ? ok(null)
    : samePrice && old.budgetId === budgetId
      ? ok(old.budgetAmount)
      : await convert(budget.currency);
  if (inBudget.isErr()) return err(inBudget.error);
  if (
    new Decimal(inAccount.value).isZero() ||
    (inBudget.value !== null && new Decimal(inBudget.value).isZero())
  )
    return err(new ValidationError('The converted amount rounds to zero', 'amount_too_small'));
  return ok({ ...input, accountAmount: inAccount.value, budgetAmount: inBudget.value });
}
export function createSpend(deps: Deps, user: string, input: CreateSpendInput): Answer<SpendDto> {
  return deps.uow(async (repos): Answer<SpendDto> => {
    const [account] = await repos.accounts.lock(user, [input.accountId]);
    if (!account || account.archivedAt) return err(new NotFoundError('account'));
    const conflict = changed(account, input.seen, input.queued);
    if (conflict) return err(conflict);
    if (account.balance === null)
      return err(new ConflictError('balance_required', 'Record a balance first'));
    const currency = await enterCurrency(repos, user, input.currency);
    if (currency.isErr()) return err(currency.error);
    await repos.budgets.hold(user, input.budgetId ? [input.budgetId] : []);
    const next = await price(deps.registry, repos, user, account, {
      id: randomUUID(),
      accountId: account.id,
      way: input.way,
      amount: input.amount,
      currency: input.currency,
      spentOn: input.spentOn,
      budgetId: input.budgetId ?? null,
      note: input.note ?? null,
    });
    if (next.isErr()) return err(next.error);
    const plan = await reconcile(repos, user, account, { after: next.value });
    if (plan.isErr()) return err(plan.error);
    const saved = await repos.spends.insert(user, next.value);
    await plan.value();
    return ok(saved);
  });
}

// editOnce/deleteOnce read the version under this same lock. Budget
// detachment can also change the row, without taking a spend edit lock.
export async function lockedSpend({ repos }: WriteDeps, user: string, id: string) {
  const found = await repos.spends.find(user, id);
  if (!found) return null;
  await repos.accounts.lock(user, [found.accountId]);
  return repos.spends.find(user, id);
}

export function updateSpend(
  deps: Deps,
  user: string,
  id: string,
  input: UpdateSpendInput,
): Answer<SpendDto> {
  return deps.uow(async (repos): Answer<SpendDto> => {
    const old = await lockedSpend({ ...deps, repos }, user, id);
    if (!old) return err(new NotFoundError('spend'));
    const account = (await repos.accounts.findById(user, old.accountId))!;
    if (old.way === 'balance') {
      if (input.way)
        return err(new ValidationError('Cannot debit a distribution', 'spend_way_fixed'));
    } else {
      const conflict = changed(account, input.seen);
      if (conflict) return err(conflict);
      if (
        input.way &&
        input.way !== old.way &&
        !(await repos.spends.charges(user, account)).some((c) => c.id === id)
      )
        return err(
          new ConflictError('spend_way_fixed', 'A later statement has absorbed this spend'),
        );
    }
    const currency = input.currency ?? old.currency;
    const entered = await enterCurrency(repos, user, currency, async () => old.currency);
    if (entered.isErr()) return err(entered.error);
    const budgetId = input.budgetId === undefined ? old.budgetId : input.budgetId;
    await repos.budgets.hold(user, budgetId ? [budgetId] : []);
    const next = await price(
      deps.registry,
      repos,
      user,
      account,
      {
        id,
        accountId: account.id,
        way: input.way ?? old.way,
        amount: input.amount ?? old.amount,
        currency,
        spentOn: input.spentOn ?? old.spentOn,
        budgetId,
        note: input.note === undefined ? old.note : input.note,
      },
      old,
    );
    if (next.isErr()) return err(next.error);
    const after = next.value;
    const plan = await reconcile(repos, user, account, { before: old, after });
    if (plan.isErr()) return err(plan.error);
    const knownChanged =
      old.way !== after.way ||
      old.currency !== currency ||
      !new Decimal(old.accountAmount).eq(after.accountAmount) ||
      !new Decimal(old.amount).eq(after.amount);
    const saved = await repos.spends.update(user, after, knownChanged);
    await plan.value();
    return ok(saved);
  });
}

export function deleteSpend(deps: Deps, user: string, id: string, seen?: SpendSeen): Answer<void> {
  return deps.uow(async (repos): Answer<void> => {
    const old = await lockedSpend({ ...deps, repos }, user, id);
    if (!old) return err(new NotFoundError('spend'));
    const account = (await repos.accounts.findById(user, old.accountId))!;
    const conflict = old.way !== 'balance' && changed(account, seen);
    if (conflict) return err(conflict);
    const plan = await reconcile(repos, user, account, { before: old });
    if (plan.isErr()) return err(plan.error);
    await repos.spends.delete(user, id);
    await plan.value();
    return ok(undefined);
  });
}

export function distribute(
  deps: Deps,
  user: string,
  input: SpendsFromBalanceInput,
): Answer<SpendDto[]> {
  return deps.uow(async (repos): Answer<SpendDto[]> => {
    const found = await repos.balances.findById(user, input.entry.id);
    if (!found) return err(new NotFoundError('balance'));
    const [account] = await repos.accounts.lock(user, [found.accountId]);
    if (
      !account ||
      account.archivedAt ||
      (!account.isSpending && (await repos.accounts.hasSpendingAccount(user)))
    )
      return err(new NotFoundError('spending account'));
    const [entry, prior] = await repos.balances.listByAccount(user, account.id, 2);
    if (!entry || !same(account.current, input.entry) || entry.origin !== 'manual' || !prior)
      return err(
        new ConflictError('spend_balance_changed', 'The balance has changed', {
          current: { ...toAccountDto(account) },
        }),
      );
    const total = input.rows.reduce((sum, r) => sum.plus(r.amount), new Addend(0));
    if (total.gt(new Addend(prior.amount).minus(entry.amount)))
      return err(
        new ValidationError('The distribution exceeds the fall', 'distribution_too_large'),
      );
    const entered = await enterCurrency(repos, user, account.currency);
    if (entered.isErr()) return err(entered.error);
    await repos.budgets.hold(
      user,
      input.rows.map((r) => r.budgetId),
    );
    const rates = ratesFor(deps.registry, repos, user, input.spentOn);
    const rows: Spend[] = [];
    for (const row of input.rows) {
      const result = await price(
        deps.registry,
        repos,
        user,
        account,
        {
          id: randomUUID(),
          accountId: account.id,
          amount: row.amount,
          currency: account.currency,
          way: 'balance',
          budgetId: row.budgetId,
          note: null,
          spentOn: input.spentOn,
        },
        undefined,
        rates,
      );
      if (result.isErr()) return err(result.error);
      rows.push(result.value);
    }
    const saved: SpendDto[] = [];
    for (const row of rows) saved.push(await repos.spends.insert(user, row));
    return ok(saved);
  });
}
