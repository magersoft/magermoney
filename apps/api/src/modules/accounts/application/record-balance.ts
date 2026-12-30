import { Addend } from '../../../shared/addend.js';
import { err, ok, type Result } from 'neverthrow';
import {
  BALANCE_MOVED,
  type BalanceEntryDto,
  type RecordBalanceInput,
} from '@magermoney/contracts';
import { Money, type UnknownCurrencyError } from '@magermoney/domain';
import type { Repos } from '../../../app.js';
import { ConflictError, NotFoundError, ValidationError } from '../../../shared/errors/http.js';
import { latestOf, writtenAt, type WrittenAt } from '../../../shared/written-at.js';
import type { AccountRow } from './account-repository.js';
import type { AccountDeps } from './create-account.js';
import { notInFuture, toBalanceDto } from './dto.js';
import { toldOf, unseenEntries, withAll, type Unseen } from './unseen.js';

const archivedBy = (archivedAt: string | null, moment: string): boolean =>
  archivedAt !== null && new Date(archivedAt).getTime() <= new Date(moment).getTime();

/**
 * A balance is what the person counted on the Account when they wrote it. If money has
 * moved there since and they could not know, it is not what is on the Account now, and
 * whether they had counted it only they can tell (ADR 0008). Nothing is written then.
 *
 * One dated by hand before an entry they did see goes into the history and changes
 * nothing of what is on the Account, so there is nothing to ask.
 */
async function movedSince(
  deps: Pick<AccountDeps, 'registry'>,
  repos: Repos,
  userId: string,
  account: AccountRow,
  input: RecordBalanceInput,
  written: WrittenAt,
): Promise<ConflictError | UnknownCurrencyError | null> {
  const unseen = await unseenEntries(repos, userId, account.id, written);
  if (!unseen.length) return null;
  const currency = deps.registry.get(account.currency);
  if (currency.isErr()) return currency.error;
  let together: Money | null = null;
  if (unseen !== 'other') {
    if (await isPast(repos, userId, account.id, input, unseen)) return null;
    const amount = Money.of(input.amount, currency.value);
    together = withAll(amount, unseen);
    /* It came to nothing, so both answers are the same one. */
    if (together?.amount.eq(amount.amount)) return null;
  }
  const { id: accountId, balance } = account;
  const newest = await repos.balances.latest(userId, accountId);
  return new ConflictError(BALANCE_MOVED, 'Money has moved on the account since this was written', {
    moved: [
      {
        accountId,
        balance: balance ?? '0',
        together: together?.toString() ?? null,
        entryId: newest?.id ?? null,
        ...(await toldOf(repos, userId, unseen)),
      },
    ],
  });
}

/** Dated by hand before an entry the person had seen: meant for the history. */
async function isPast(
  repos: Repos,
  userId: string,
  accountId: string,
  { recordedAt }: RecordBalanceInput,
  unseen: readonly Unseen[],
): Promise<boolean> {
  if (recordedAt === undefined) return false;
  const newest = await repos.balances.listByAccount(userId, accountId, unseen.length + 1);
  const known = newest.find((e) => !unseen.some((u) => u.entry.id === e.id));
  return known !== undefined && known.recordedAt > recordedAt;
}

export const recordBalance =
  (deps: AccountDeps) =>
  async (
    userId: string,
    accountId: string,
    input: RecordBalanceInput,
  ): Promise<
    Result<BalanceEntryDto, NotFoundError | ConflictError | ValidationError | UnknownCurrencyError>
  > => {
    /* Counted back from the moment it has come in: it may wait for the lock below. */
    const written = writtenAt(deps.clock, input.written);
    // The account row is locked for the whole write, so an edit of the current
    // entry and a new entry on the same account can never interleave, and the
    // account cannot go to the archive in between.
    return deps.uow(async (repos) => {
      const [account] = await repos.accounts.lock(userId, [accountId]);
      if (!account) return err(new NotFoundError('account'));
      if (input.activeAt !== undefined && archivedBy(account.archivedAt, input.activeAt))
        return err(
          new ConflictError('account_archived_meanwhile', 'The account was already archived'),
        );
      const now = deps.clock.now();
      if (input.recordedAt !== undefined && !notInFuture(input.recordedAt, now))
        return err(
          new ValidationError('A balance cannot be dated in the future', 'recorded_in_future'),
        );
      const conflict = await movedSince(deps, repos, userId, account, input, written);
      if (conflict) return err(conflict);
      /* The device's own writes made before it lie under it, though they have arrived later. */
      const recordedAt = input.recordedAt ?? latestOf(written.at, account.balanceRecordedAt);
      const row = await repos.balances.insert(userId, {
        accountId,
        amount: input.amount,
        recordedAt,
        origin: 'manual',
        transferId: null,
        note: input.note ?? null,
      });
      const fell =
        account.balance !== null &&
        (input.recordedAt === undefined ||
          (await repos.balances.latest(userId, accountId))?.id === row.id)
          ? new Addend(account.balance).minus(row.amount)
          : null;
      return ok({ ...toBalanceDto(row), fell: fell?.gt(0) ? fell.toFixed() : null });
    });
  };
