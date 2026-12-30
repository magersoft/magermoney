import { err, ok, type Result } from 'neverthrow';
import { Decimal, UnknownCurrencyError, type Clock, type CurrencyLookup } from '@magermoney/domain';
import type {
  BudgetSpends,
  BudgetDto,
  BudgetInput,
  UpdateBudgetInput,
} from '@magermoney/contracts';
import type { Repos } from '../../../app.js';
import type { UnitOfWork } from '../../../shared/db/unit-of-work.js';
import { ConflictError, NotFoundError, ValidationError } from '../../../shared/errors/http.js';
import { enterCurrency } from '../../currencies/application/enter-currency.js';
import type { BudgetPatch, NewBudget } from './budget-repository.js';
import { toBudgetDto } from './dto.js';

export interface BudgetDeps {
  /** The currency is held while the budget is written in it. */
  uow: UnitOfWork<Repos>;
  repos: Pick<Repos, 'budgets'>;
  registry: CurrencyLookup;
  clock: Clock;
}
export type BudgetFailure = ConflictError | NotFoundError | ValidationError | UnknownCurrencyError;

type BudgetShape = Pick<NewBudget, 'monthlyLimit' | 'currency' | 'activeFrom' | 'activeTo'>;

function checkShape(deps: BudgetDeps, b: BudgetShape): Result<true, BudgetFailure> {
  if (!deps.registry.has(b.currency)) return err(new UnknownCurrencyError(b.currency));
  if (b.monthlyLimit.trim().startsWith('-'))
    return err(new ValidationError('A budget limit cannot be negative', 'negative_amount'));
  if (b.activeTo !== null && b.activeTo < b.activeFrom)
    return err(new ValidationError('activeTo is before activeFrom', 'active_period_invalid'));
  return ok(true);
}

/** Ended budgets are part of the list: the client decides what "active today" means. */
export const listBudgets =
  (deps: BudgetDeps) =>
  async (userId: string): Promise<BudgetDto[]> =>
    (await deps.repos.budgets.list(userId)).map(toBudgetDto);

export const createBudget =
  (deps: BudgetDeps) =>
  async (userId: string, input: BudgetInput): Promise<Result<BudgetDto, BudgetFailure>> => {
    const data: NewBudget = {
      name: input.name.trim(),
      icon: input.icon ?? null,
      monthlyLimit: input.monthlyLimit,
      currency: input.currency,
      activeFrom: input.activeFrom ?? deps.clock.today(),
      activeTo: input.activeTo ?? null,
    };
    const checked = checkShape(deps, data);
    if (checked.isErr()) return err(checked.error);
    return deps.uow(async (repos) =>
      (await enterCurrency(repos, userId, data.currency)).asyncMap(async () =>
        toBudgetDto(await repos.budgets.insert(userId, data)),
      ),
    );
  };

export const updateBudget =
  (deps: BudgetDeps) =>
  async (
    userId: string,
    id: string,
    input: UpdateBudgetInput,
  ): Promise<Result<BudgetDto, BudgetFailure>> => {
    const current = await deps.repos.budgets.findById(userId, id);
    if (!current) return err(new NotFoundError('budget'));
    const patch: BudgetPatch = {};
    if (input.name !== undefined) patch.name = input.name.trim();
    if (input.icon !== undefined) patch.icon = input.icon;
    if (input.monthlyLimit !== undefined) patch.monthlyLimit = input.monthlyLimit;
    if (input.currency !== undefined) patch.currency = input.currency;
    if (input.activeFrom !== undefined) patch.activeFrom = input.activeFrom;
    if (input.activeTo !== undefined) patch.activeTo = input.activeTo;
    const checked = checkShape(deps, { ...current, ...patch });
    if (checked.isErr()) return err(checked.error);
    return deps.uow(async (repos): Promise<Result<BudgetDto, BudgetFailure>> => {
      if (patch.currency !== undefined) {
        const entered = await enterCurrency(
          repos,
          userId,
          patch.currency,
          async () => (await repos.budgets.findById(userId, id))?.currency,
        );
        if (entered.isErr()) return err(entered.error);
        await repos.budgets.hold(userId, [id]);
        const held = await repos.budgets.findById(userId, id);
        if (held?.spends?.count && held.currency !== patch.currency)
          return err(
            new ConflictError('budget_has_spends', 'The budget has spends', {
              current: { ...toBudgetDto(held) },
            }),
          );
      }
      const row = await repos.budgets.update(userId, id, patch);
      return row ? ok(toBudgetDto(row)) : err(new NotFoundError('budget'));
    });
  };

export const deleteBudget =
  (deps: BudgetDeps) =>
  (
    user: string,
    id: string,
    seen?: BudgetSpends,
  ): Promise<Result<void, NotFoundError | ConflictError>> =>
    deps.uow(async (repos) => {
      await repos.accounts.lockAll(user);
      await repos.budgets.hold(user, [id]);
      const budget = await repos.budgets.findById(user, id);
      if (!budget) return err(new NotFoundError('budget'));
      const total = budget.spends ?? { count: 0, total: '0' };
      if ((seen?.count ?? 0) !== total.count || !new Decimal(seen?.total ?? '0').eq(total.total))
        return err(
          new ConflictError('budget_has_spends', 'Confirm the current spend total', {
            current: { ...toBudgetDto(budget) },
          }),
        );
      if (total.count) await repos.spends.detach(user, id);
      await repos.budgets.delete(user, id);
      return ok(undefined);
    });
