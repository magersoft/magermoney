import { err, ok, type Result } from 'neverthrow';
import {
  RateTable,
  monthPlannedOutgoUsd,
  pickRatesOn,
  previewSnapshot,
  type Clock,
  type CurrencyLookup,
  type IsoDate,
  type Rate,
  type RateMissingError,
  type UnknownCurrencyError,
  type YearMonth,
} from '@magermoney/domain';
import type { Repos } from '../../../app.js';
import type { UnitOfWork } from '../../../shared/db/unit-of-work.js';
import type { ConflictError, NotFoundError, ValidationError } from '../../../shared/errors/http.js';
import type { RateRepository } from '../../rates/application/rate-repository.js';
import { all, toAccount, toBudget, toExpense, toRate } from './domain-rows.js';
import { noAccounts } from './errors.js';
import type { FrozenMonth } from './snapshot-repository.js';

export interface SnapshotDeps {
  uow: UnitOfWork<Repos>;
  repos: Repos;
  registry: CurrencyLookup;
  clock: Clock;
}

export type SnapshotFailure =
  ConflictError | NotFoundError | ValidationError | RateMissingError | UnknownCurrencyError;

/**
 * The rates in force on `day` that the person can see: the shared ones and
 * their own, one per currency, by the rule `/rates` follows. Every currency is
 * kept, not only the Accounts' ones, so a currency added to the display
 * switch later can still be derived (ADR 0005).
 */
export const ratesOn = async (
  rates: RateRepository,
  userId: string,
  day: IsoDate,
): Promise<Rate[]> => pickRatesOn(await rates.latestOnOrBefore(day, userId), day).map(toRate);

/**
 * What closing `month` on `today` freezes: the latest balance of every active
 * Account, the rates of the day and the month's plan in dollars, all read
 * through the unit of work's repositories. The Accounts are locked first, so
 * none can be deleted, or get a new balance, between being read and being
 * frozen. Refuses before anything is written.
 */
export async function freezeMonth(
  registry: CurrencyLookup,
  repos: Repos,
  input: { userId: string; month: YearMonth; today: IsoDate; comment: string | null },
): Promise<Result<FrozenMonth, SnapshotFailure>> {
  const { userId, month, today } = input;
  const rates = await ratesOn(repos.rates, userId, today);
  const active = (await repos.accounts.list(userId)).filter((a) => a.archivedAt === null);
  if (active.length === 0) return err(noAccounts());
  const locked = (
    await repos.accounts.lock(
      userId,
      active.map((a) => a.id),
    )
  ).filter((a) => a.archivedAt === null);
  if (locked.length === 0) return err(noAccounts());
  const accounts = all(locked, (r) => toAccount(registry, r));
  const expenses = all(await repos.expenses.list(userId), (r) => toExpense(registry, r));
  const budgets = all(await repos.budgets.list(userId), (r) => toBudget(registry, r));
  if (accounts.isErr()) return err(accounts.error);
  if (expenses.isErr()) return err(expenses.error);
  if (budgets.isErr()) return err(budgets.error);
  const plan = monthPlannedOutgoUsd({
    expenses: expenses.value,
    budgets: budgets.value,
    month,
    table: new RateTable(today, rates, registry),
    registry,
  });
  if (plan.isErr()) return err(plan.error);
  const s = previewSnapshot({
    month,
    today,
    accounts: accounts.value,
    rates,
    plannedOutgoUsd: plan.value,
    comment: input.comment,
  });
  return ok({
    takenOn: s.takenOn,
    plannedOutgoUsd: s.plannedOutgoUsd?.toFixed() ?? null,
    comment: s.comment,
    balances: s.balances.map((b) => ({
      accountId: b.accountId,
      amount: b.amount.amount.toFixed(),
      currency: b.amount.currency.code,
    })),
    rates: s.rates.map((r) => ({ base: r.base, valueInUsd: r.value.toFixed() })),
  });
}
