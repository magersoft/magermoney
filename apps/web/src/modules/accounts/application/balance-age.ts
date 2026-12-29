import type { AccountDto } from '@magermoney/contracts';
import { daysBetween, oldBalanceList, overdueBalance } from '@magermoney/domain';
import { localDay, todayIso } from '@/shared/dates/today';

/**
 * A balance written down this many days ago is old. One number for the whole
 * app: the line under the total, the rows of the list and the first step of a
 * month close. A month is what the app itself asks for, a close; and an account
 * that hardly ever moves is asked about once a month at the most, which one
 * press answers.
 */
export { OLD_AFTER } from '@magermoney/domain';

/**
 * When the owner last wrote this balance down. A transfer or an inflow moves
 * the balance too, but nobody has looked at the account then. A list saved
 * before the API told the two apart has only the date of the last entry.
 */
export const declaredAt = (a: AccountDto): string | null =>
  a.balanceDeclaredAt === undefined ? a.balanceRecordedAt : a.balanceDeclaredAt;

/** An account nobody wrote a balance for has waited longer than any other. */
export const writtenAt = (a: AccountDto): number => {
  const at = declaredAt(a);
  return at === null ? -Infinity : new Date(at).getTime();
};

/**
 * How many days ago that was, by the person's own calendar: what was written
 * late in the evening is yesterday's in the morning, whatever the day is in
 * UTC. Null where nobody has written it yet.
 *
 * It is the age of what the person said, and has nothing to do with the age of
 * the server's answer, which the line under the bar tells (`receivedAt`).
 */
export function balanceAge(a: AccountDto, today = todayIso()): number | null {
  const at = declaredAt(a);
  return at === null ? null : Math.max(0, daysBetween(localDay(at), today));
}

export function isOld(a: AccountDto, today = todayIso()): boolean {
  const age = balanceAge(a, today);
  return overdueBalance(age);
}

/** The accounts worth going through, the one left the longest first. Never by an amount: the order is seen while amounts are hidden. */
export const oldBalances = (accounts: readonly AccountDto[], today = todayIso()): AccountDto[] =>
  oldBalanceList(
    accounts.map((account) => ({
      account,
      archivedAt: account.archivedAt,
      balanceDeclaredAt: declaredAt(account),
    })),
    today,
    localDay,
  ).map(({ account }) => account);
