import type { AccountDto } from '@magermoney/contracts';

/** An account nobody wrote a balance for has waited longer than any other. */
const writtenAt = (a: AccountDto) =>
  a.balanceRecordedAt === null ? -Infinity : new Date(a.balanceRecordedAt).getTime();

/**
 * The accounts in the order a balance is written down in: the one updated last
 * comes first, for whoever keeps one of them every day, and after it those not
 * updated for the longest, for whoever goes through all of them before a close.
 * Written down, an account takes the first place, and the next one that waits
 * is always the second.
 *
 * Only the day matters and never an amount, so the order says nothing while
 * amounts are hidden. Equal ones keep the order their owner gave them.
 */
export function balanceOrder(accounts: readonly AccountDto[]): AccountDto[] {
  const active = accounts.filter((a) => a.archivedAt === null);
  const waiting = [...active].sort((a, b) => writtenAt(a) - writtenAt(b));
  const last = active.reduce<AccountDto | undefined>(
    (latest, a) =>
      a.balanceRecordedAt !== null && (!latest || writtenAt(a) > writtenAt(latest)) ? a : latest,
    undefined,
  );
  return last ? [last, ...waiting.filter((a) => a !== last)] : waiting;
}
