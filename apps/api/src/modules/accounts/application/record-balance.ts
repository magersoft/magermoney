import { err, ok, type Result } from 'neverthrow';
import type { BalanceEntryDto, RecordBalanceInput } from '@magermoney/contracts';
import { ConflictError, NotFoundError, ValidationError } from '../../../shared/errors/http.js';
import type { AccountDeps } from './create-account.js';
import { notInFuture, toBalanceDto } from './dto.js';

const archivedBy = (archivedAt: string | null, moment: string): boolean =>
  archivedAt !== null && new Date(archivedAt).getTime() <= new Date(moment).getTime();

export const recordBalance =
  (deps: AccountDeps) =>
  async (
    userId: string,
    accountId: string,
    input: RecordBalanceInput,
  ): Promise<Result<BalanceEntryDto, NotFoundError | ConflictError | ValidationError>> =>
    // The account row is locked for the whole write, so an edit of the current
    // entry and a new entry on the same account can never interleave, and the
    // account cannot go to the archive in between.
    deps.uow(async (repos) => {
      const [account] = await repos.accounts.lock(userId, [accountId]);
      if (!account) return err(new NotFoundError('account'));
      if (input.activeAt !== undefined && archivedBy(account.archivedAt, input.activeAt))
        return err(
          new ConflictError('account_archived_meanwhile', 'The account was already archived'),
        );
      const now = deps.clock.now();
      const recordedAt = input.recordedAt ?? now.toISOString();
      if (!notInFuture(recordedAt, now))
        return err(
          new ValidationError('A balance cannot be dated in the future', 'recorded_in_future'),
        );
      const row = await repos.balances.insert(userId, {
        accountId,
        amount: input.amount,
        recordedAt,
        origin: 'manual',
        transferId: null,
        note: input.note ?? null,
      });
      return ok(toBalanceDto(row));
    });
