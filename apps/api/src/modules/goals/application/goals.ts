import { err, ok, type Result } from 'neverthrow';
import {
  coversTarget,
  Decimal,
  UnknownCurrencyError,
  type Clock,
  type CurrencyLookup,
} from '@magermoney/domain';
import {
  RECORD_CHANGED,
  type GoalDto,
  type GoalInput,
  type UpdateGoalInput,
} from '@magermoney/contracts';
import type { Repos } from '../../../app.js';
import type { UnitOfWork } from '../../../shared/db/unit-of-work.js';
import { ConflictError, NotFoundError, ValidationError } from '../../../shared/errors/http.js';
import { enterCurrency } from '../../currencies/application/enter-currency.js';
import type { GoalPatch, NewGoal } from './goal-repository.js';
import { toGoalDto } from './dto.js';

export interface GoalDeps {
  repos: Pick<Repos, 'goals' | 'accounts'>;
  registry: CurrencyLookup;
  clock: Clock;
  uow: UnitOfWork<Repos>;
}
export type GoalFailure = NotFoundError | ValidationError | UnknownCurrencyError | ConflictError;

type GoalShape = Pick<NewGoal, 'targetAmount' | 'currency'>;

function checkShape(deps: GoalDeps, g: GoalShape): Result<true, GoalFailure> {
  if (!deps.registry.has(g.currency)) return err(new UnknownCurrencyError(g.currency));
  const amount = g.targetAmount.trim();
  if (amount.startsWith('-') || /^0+(\.0+)?$/.test(amount))
    return err(new ValidationError('A goal must aim at more than nothing', 'non_positive_amount'));
  return ok(true);
}

/** Archived goals are part of the list: the client decides what it shows. */
export const listGoals =
  (deps: GoalDeps) =>
  async (userId: string): Promise<GoalDto[]> =>
    (await deps.repos.goals.list(userId)).map(toGoalDto);

export const getGoal =
  (deps: GoalDeps) =>
  async (userId: string, id: string): Promise<Result<GoalDto, NotFoundError>> => {
    const row = await deps.repos.goals.findById(userId, id);
    return row ? ok(toGoalDto(row)) : err(new NotFoundError('goal'));
  };

/**
 * A Goal and the Accounts that fund it from the start are one write: a failure
 * between them would leave a Goal nothing is saved on, and a person who tries
 * again would have two. Check the names seen while the accounts are held.
 * Older clients only ask for accounts that were free when they saw them.
 */
export const createGoal =
  (deps: GoalDeps) =>
  async (userId: string, input: GoalInput): Promise<Result<GoalDto, GoalFailure>> => {
    const data: NewGoal = {
      name: input.name.trim(),
      icon: input.icon ?? null,
      color: input.color ?? null,
      targetAmount: input.targetAmount,
      targetRule: input.targetRule ?? null,
      currency: input.currency,
      targetDate: input.targetDate ?? null,
      achievedAt: null,
      archivedAt: null,
      sortOrder: 0,
    };
    const checked = checkShape(deps, data);
    if (checked.isErr()) return err(checked.error);
    const ids = [...new Set(input.accountIds ?? [])];
    return deps.uow(async (repos): Promise<Result<GoalDto, GoalFailure>> => {
      /* The account first and the currency after it, as everywhere: a change of the account's currency holds them so. */
      const accounts = ids.length === 0 ? [] : await repos.accounts.lock(userId, ids);
      if (accounts.length !== ids.length) return err(new NotFoundError('account'));
      if (accounts.some((a) => a.archivedAt !== null))
        return err(new ConflictError('account_archived', 'An archived account funds no goal'));
      if (
        accounts.some((a) => {
          const linked = a.goalIds ?? (a.goalId ? [a.goalId] : []);
          const seen = input.sharedWith?.[a.id] ?? [];
          return linked.length !== seen.length || linked.some((id) => !seen.includes(id));
        })
      )
        return err(
          new ConflictError('account_already_linked', 'That account already funds another goal'),
        );
      if (data.targetRule?.kind === 'income') {
        const source = await repos.incomeSources.hold(userId, data.targetRule.sourceId, true);
        if (!source) return err(new NotFoundError('income source'));
        if (source.separate)
          return err(
            new ValidationError('A goal requires personal income', 'separate_income_source'),
          );
      }
      const entered = await enterCurrency(repos, userId, data.currency);
      if (entered.isErr()) return err(entered.error);
      data.sortOrder = (await repos.goals.list(userId)).reduce(
        (next, g) => Math.max(next, g.sortOrder + 1),
        0,
      );
      const goal = await repos.goals.insert(userId, data);
      if (ids.length === 0) return ok(toGoalDto(goal));
      for (const a of accounts) {
        // Even an empty preview identifies a new client. A parked legacy
        // unlink must not take away the new link on an otherwise free account.
        if (input.sharedWith !== undefined)
          await repos.accounts.update(userId, a.id, {
            goalIds: [...(a.goalIds ?? []), goal.id].sort(),
          });
        else await repos.accounts.setGoal(userId, a.id, goal.id);
      }
      await stampFromSameCurrency({ ...deps, repos })(userId, goal.id);
      return ok(toGoalDto((await repos.goals.findById(userId, goal.id))!));
    });
  };

const toPatch = (input: UpdateGoalInput): GoalPatch => {
  const patch: GoalPatch = {};
  if (input.sortOrder !== undefined) patch.sortOrder = input.sortOrder;
  if (input.targetRule !== undefined) patch.targetRule = input.targetRule;
  if (input.name !== undefined) patch.name = input.name.trim();
  if (input.icon !== undefined) patch.icon = input.icon;
  if (input.color !== undefined) patch.color = input.color;
  if (input.targetAmount !== undefined) patch.targetAmount = input.targetAmount;
  if (input.currency !== undefined) patch.currency = input.currency;
  if (input.targetDate !== undefined) patch.targetDate = input.targetDate;
  if (input.achievedAt !== undefined) patch.achievedAt = input.achievedAt;
  if (input.archivedAt !== undefined) patch.archivedAt = input.archivedAt;
  return patch;
};

/**
 * Whether the person was told of every account that goes free with the goal. The link is a
 * field of the Account, so the version of the goal knows nothing of it. Asked while the
 * Accounts are held, so that none comes in between.
 */
const wereNamed = async (
  repos: Repos,
  userId: string,
  id: string,
  named: readonly string[] | undefined,
): Promise<boolean> =>
  named === undefined ||
  (await repos.accounts.listByGoal(userId, id)).every((account) => named.includes(account.id));

/**
 * Archiving is the one place a Goal writes outside its own table. The stamp and
 * the release belong to one decision, so they belong to one transaction: split
 * across two, an interrupted request leaves an archived Goal whose Accounts
 * still believe they are taken, and they never appear in the "free accounts"
 * list again.
 */
export const updateGoal =
  (deps: GoalDeps) =>
  async (
    userId: string,
    id: string,
    input: UpdateGoalInput,
  ): Promise<Result<GoalDto, GoalFailure>> => {
    const current = await deps.repos.goals.findById(userId, id);
    if (!current) return err(new NotFoundError('goal'));
    const patch = toPatch(input);
    const checked = checkShape(deps, { ...current, ...patch });
    if (checked.isErr()) return err(checked.error);

    /* The stamp was for the amount it aimed at then. Its owner may still set it in the same write. */
    const aimsElsewhere =
      patch.targetRule !== undefined ||
      (patch.currency !== undefined && patch.currency !== current.currency) ||
      (patch.targetAmount !== undefined &&
        !new Decimal(patch.targetAmount).eq(current.targetAmount));
    if (aimsElsewhere && patch.achievedAt === undefined) patch.achievedAt = null;

    const isArchiving = patch.archivedAt != null && current.archivedAt === null;
    return deps.uow(async (repos): Promise<Result<GoalDto, GoalFailure>> => {
      if (isArchiving || patch.sortOrder !== undefined) await repos.accounts.lockAll(userId);
      if (isArchiving) {
        if (!(await wereNamed(repos, userId, id, input.releases)))
          return err(
            new ConflictError(RECORD_CHANGED, 'An account was linked to the goal since', {
              current: toGoalDto((await repos.goals.findById(userId, id)) ?? current),
            }),
          );
      }
      if (patch.targetRule?.kind === 'income') {
        const source = await repos.incomeSources.hold(userId, patch.targetRule.sourceId, true);
        if (!source) return err(new NotFoundError('income source'));
        if (source.separate)
          return err(
            new ValidationError('A goal requires personal income', 'separate_income_source'),
          );
      }
      if (patch.currency !== undefined || patch.archivedAt === null) {
        const entered = await enterCurrency(
          repos,
          userId,
          patch.currency ?? current.currency,
          async () => {
            const now = await repos.goals.findById(userId, id);
            // A deleted goal does not hold its currency, so one that comes back enters it anew.
            const returns = patch.archivedAt === null && now?.archivedAt !== null;
            return returns ? null : now?.currency;
          },
        );
        if (entered.isErr()) return err(entered.error);
      }
      const row = await repos.goals.update(userId, id, patch);
      if (isArchiving) await repos.accounts.clearGoal(userId, id);
      else if (row && patch.sortOrder !== undefined) {
        for (const account of await repos.accounts.listByGoal(userId, id)) {
          if (account.goalIds && account.goalIds.length > 1)
            await repos.accounts.update(userId, account.id, { goalIds: account.goalIds });
        }
      }
      return row ? ok(toGoalDto(row)) : err(new NotFoundError('goal'));
    });
  };

/**
 * A Goal is stamped as achieved on the strength of the Accounts that hold its
 * own currency, and those alone. Converting the others would need a rate table,
 * which no request path here has — and a stamp that depends on today's rate is
 * a stamp that a rate could take back. A Goal funded entirely in other
 * currencies is stamped by the next same-currency write, or by its owner.
 *
 * It is the screen's own rule (`goalReached`): an archived Account stays linked
 * and holds nothing for the Goal, and a debt in another currency takes back an
 * amount nobody knows here, so over one there is no stamp. The stamp is never
 * taken back, and a wrong one would be on the screen for good.
 */
export const stampFromSameCurrency =
  (deps: GoalDeps) =>
  async (userId: string, goalId: string): Promise<void> => {
    const goal = await deps.repos.goals.findById(userId, goalId);
    if (!goal || goal.targetRule || goal.achievedAt !== null) return;
    const accounts = await deps.repos.accounts.listByGoal(userId, goalId);
    if (accounts.some((a) => (a.goalIds?.length ?? 0) > 1)) return;
    const linked = accounts
      .filter((a) => a.archivedAt === null)
      .map((a) => ({ currency: a.currency, balance: new Decimal(a.balance ?? '0') }));
    if (linked.some((a) => a.currency !== goal.currency && a.balance.lt(0))) return;
    const funded = linked
      .filter((a) => a.currency === goal.currency)
      .reduce((sum, a) => sum.plus(a.balance), new Decimal(0));
    if (coversTarget(new Decimal(goal.targetAmount).minus(funded)))
      await deps.repos.goals.update(userId, goalId, { achievedAt: deps.clock.now().toISOString() });
  };

/**
 * Release only this goal's links, advancing account versions as on archive.
 * An account on its way to the goal waits, then finds that there is none.
 */
export const deleteGoal =
  (deps: GoalDeps) =>
  (userId: string, id: string): Promise<Result<void, NotFoundError>> =>
    deps.uow(async (repos) => {
      await repos.accounts.lockAll(userId);
      await repos.accounts.clearGoal(userId, id);
      return (await repos.goals.delete(userId, id))
        ? ok(undefined)
        : err(new NotFoundError('goal'));
    });
