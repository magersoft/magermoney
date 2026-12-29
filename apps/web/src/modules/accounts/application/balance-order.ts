import type { AccountDto } from '@magermoney/contracts';
import type { IsoDate } from '@magermoney/domain';
import { declaredAt, writtenAt } from './balance-age';
import { localDay } from '@/shared/dates/today';

/**
 * The accounts in the order a balance is written down in. What was written
 * today is done and goes to the end; `today` is a day of the person's own
 * calendar. Of the others the one updated last comes first, for whoever keeps
 * one of them every day, and after it those not updated for the longest, for
 * whoever goes through all of them before a close: the next one that waits is
 * always the first or the second.
 *
 * Only the day matters and never an amount, so the order says nothing while
 * amounts are hidden. Equal ones keep the order their owner gave them.
 */
export function balanceOrder(accounts: readonly AccountDto[], today: IsoDate): AccountDto[] {
  const longestFirst = accounts
    .filter((a) => a.archivedAt === null)
    .sort((a, b) => writtenAt(a) - writtenAt(b));
  const isDone = (a: AccountDto) => {
    const at = declaredAt(a);
    return at !== null && localDay(at) >= today;
  };
  const done = longestFirst.filter(isDone);
  const waiting = longestFirst.filter((a) => !isDone(a));
  const newest = Math.max(...waiting.map(writtenAt));
  const last = Number.isFinite(newest) ? waiting.find((a) => writtenAt(a) === newest) : undefined;
  return [...(last ? [last] : []), ...waiting.filter((a) => a !== last), ...done];
}
