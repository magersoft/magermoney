import { daysBetween } from './calendar.js';
import type { IsoDate } from './rate.js';

export const OLD_AFTER = 30;
export const overdueBalance = (age: number | null) => age === null || age >= OLD_AFTER;

/** Only a manual declaration refreshes the balance. The caller supplies the device calendar. */
export function oldBalanceList<
  T extends { archivedAt: string | null; balanceDeclaredAt: string | null },
>(accounts: readonly T[], today: IsoDate, day: (instant: string) => IsoDate): T[] {
  const time = (a: T) =>
    a.balanceDeclaredAt === null ? -Infinity : Date.parse(a.balanceDeclaredAt);
  return accounts
    .filter(
      (a) =>
        a.archivedAt === null &&
        overdueBalance(
          a.balanceDeclaredAt === null ? null : daysBetween(day(a.balanceDeclaredAt), today),
        ),
    )
    .sort((a, b) => time(a) - time(b) || 0);
}
