/**
 * An account's last twelve months, one balance for each: what it held when the
 * month ended, or holds now. Pure, like the month it sits beside
 * (`account-period.ts`).
 *
 * A balance is declared and stands until the next one (CONTEXT.md, Balance
 * entry), so a month nobody wrote anything in ends with the balance it began
 * with. A month before the first entry has none, which is not the same as zero.
 */
import type { BalanceEntryDto } from '@magermoney/contracts';
import { Decimal, addDays, firstOfMonth, lastOfMonth, type IsoDate } from '@magermoney/domain';
import { localDay } from './account-period';

export const YEAR = 12;

export interface AccountMonth {
  /** The month, as its first day. */
  month: IsoDate;
  /** Exact, as declared. Null before the account had a balance. */
  balance: string | null;
  /** 0..1 of the highest month here, for drawing only (ADR 0001). A debt has no height. */
  height: number;
}

/** The twelve months that end with the one `last` falls in, oldest first. */
export function accountYear(entries: readonly BalanceEntryDto[], last: IsoDate): AccountMonth[] {
  const oldestFirst = [...entries].sort(
    (a, b) => a.recordedAt.localeCompare(b.recordedAt) || a.id.localeCompare(b.id),
  );
  const months: { month: IsoDate; balance: string | null }[] = [];
  let month = firstOfMonth(last);
  for (let i = 0; i < YEAR; i += 1) {
    const end = lastOfMonth(month);
    const standing = oldestFirst.findLast((e) => localDay(e.recordedAt) <= end);
    months.unshift({ month, balance: standing?.amount ?? null });
    month = firstOfMonth(addDays(month, -1));
  }
  const top = months.reduce(
    (max, m) => (m.balance === null ? max : Decimal.max(max, m.balance)),
    new Decimal(0),
  );
  return months.map((m) => ({
    ...m,
    height:
      m.balance === null || top.isZero() ? 0 : Decimal.max(0, m.balance).dividedBy(top).toNumber(),
  }));
}
