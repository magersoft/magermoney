import { err, ok, type Result } from 'neverthrow';
import { UnknownCurrencyError } from '@magermoney/domain';
import type { AccountDto, UpdateAccountInput } from '@magermoney/contracts';
import { stampFromSameCurrency } from '../../goals/application/goals.js';
import { ConflictError, NotFoundError, type ValidationError } from '../../../shared/errors/http.js';
import { enterCurrency } from '../../currencies/application/enter-currency.js';
import type { AccountPatch } from './account-repository.js';
import type { AccountDeps } from './create-account.js';
import { toAccountDto } from './dto.js';

const CARD_NULLS: AccountPatch = {
  cardType: null,
  cardLast4: null,
  cardNetwork: null,
  cardTier: null,
  cardExpires: null,
};

/**
 * Hold the account while checking the requested set of goals, or its
 * single legacy slot, and while changing those links (ADR 0035). A
 * change of currency holds it too, and the new currency beside it, so neither a
 * balance nor the currency's removal slips in between the check and the write.
 */
export const updateAccount =
  (deps: AccountDeps) =>
  (userId: string, id: string, input: UpdateAccountInput): ReturnType<ReturnType<typeof write>> =>
    input.goalIds || input.goalId !== undefined || input.currency !== undefined
      ? deps.uow(async (repos) => {
          await repos.accounts.lock(userId, [id]);
          if (
            input.currency !== undefined &&
            input.currency !== (await repos.accounts.findById(userId, id))?.currency &&
            (await repos.spends.has(userId, id))
          )
            return err(new ConflictError('account_has_spends', 'The account has spends'));
          return write({ ...deps, repos, uow: (fn) => fn(repos) })(userId, id, input);
        })
      : write(deps)(userId, id, input);

const write =
  (deps: AccountDeps) =>
  async (
    userId: string,
    id: string,
    input: UpdateAccountInput,
  ): Promise<
    Result<AccountDto, NotFoundError | ConflictError | ValidationError | UnknownCurrencyError>
  > => {
    const current = await deps.repos.accounts.findById(userId, id);
    if (!current) return err(new NotFoundError('account'));
    if (input.currency !== undefined && !deps.registry.has(input.currency))
      return err(new UnknownCurrencyError(input.currency));
    if (
      input.currency !== undefined &&
      input.currency !== current.currency &&
      (await deps.repos.accounts.countEntries(userId, id)) > 0
    )
      return err(
        new ConflictError(
          'account_has_history',
          'The currency cannot change once balances are recorded',
        ),
      );
    const selected = input.goalIds && new Set(input.goalIds);
    if (selected) {
      for (const goalId of selected) {
        const goal = await deps.repos.goals.findById(userId, goalId);
        if (!goal) return err(new NotFoundError('goal'));
        if (goal.archivedAt !== null) {
          // A legacy archive cleared only goal_id. Retire that stale link on
          // the next explicit edit, but still refuse a new link to an archive.
          if (!current.goalIds?.includes(goalId))
            return err(new ConflictError('goal_archived', 'That goal is archived'));
          selected.delete(goalId);
        }
        if (current.archivedAt !== null && !current.goalIds?.includes(goalId))
          return err(new ConflictError('account_archived', 'That account is archived'));
      }
    }
    if (input.goalId !== undefined && input.goalId !== null) {
      const goal = await deps.repos.goals.findById(userId, input.goalId);
      if (!goal) return err(new NotFoundError('goal'));
      if (goal.archivedAt !== null)
        return err(new ConflictError('goal_archived', 'That goal is archived'));
      if (current.goalId !== null && current.goalId !== input.goalId)
        return err(
          new ConflictError('account_already_linked', 'That account already funds another goal'),
        );
    }
    if (input.currency !== undefined) {
      const entered = await enterCurrency(
        deps.repos,
        userId,
        input.currency,
        async () => current.currency,
      );
      if (entered.isErr()) return err(entered.error);
    }
    const kind = input.kind ?? current.kind;
    const patch = { ...input, ...(kind === 'card' ? {} : CARD_NULLS) } as AccountPatch;
    if (selected) patch.goalIds = [...selected].sort();
    const row = await deps.repos.accounts.update(userId, id, patch);
    if (!row) return err(new NotFoundError('account'));
    if (patch.goalIds?.length === 1) await stampFromSameCurrency(deps)(userId, patch.goalIds[0]!);
    if (input.goalId) await stampFromSameCurrency(deps)(userId, input.goalId);
    return ok(toAccountDto(row));
  };
