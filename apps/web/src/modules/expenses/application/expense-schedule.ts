import {
  addDays,
  firstOfMonth,
  lastOfMonth,
  occurrencesBetween,
  type Expense,
  type IsoDate,
} from '@magermoney/domain';

/** The first charge on or after a day, including the next annual renewal. */
export const chargeFrom = (e: Expense, from: IsoDate) =>
  occurrencesBetween(e, from, addDays(from, 366))[0]?.date ?? null;

type Caption = { kind: 'charge' | 'firstCharge' | 'until'; date: IsoDate };

/** A caption on an active expense. Today shows the next payment, while
 * another month shows its own payment if there is one. Dates never set
 * the order of the rows or decide what counts towards the category. */
export function expenseDate(e: Expense, today: IsoDate, month: IsoDate): Caption | undefined {
  if (e.billingDay === null || (e.period === 'yearly' && e.billingMonth === null)) return;
  const start = firstOfMonth(month);
  const current = start === firstOfMonth(today);
  const from = current ? today : start;
  const date = occurrencesBetween(e, from, lastOfMonth(month))[0]?.date;
  if (date) return { kind: 'charge', date };

  // In a past month, a yearly renewal outside the month is dated from today.
  const after = addDays(lastOfMonth(month), 1);
  const next = chargeFrom(e, e.period === 'yearly' && today > after ? today : after);
  if (next)
    return { kind: !current && e.period === 'monthly' ? 'firstCharge' : 'charge', date: next };
  if (e.activeTo) return { kind: 'until', date: e.activeTo };
}
