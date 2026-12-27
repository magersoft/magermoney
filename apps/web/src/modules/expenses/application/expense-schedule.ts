import {
  addDays,
  firstOfMonth,
  lastOfMonth,
  monthlyAmount,
  occurrencesBetween,
  type Expense,
  type IsoDate,
} from '@magermoney/domain';
import type { ExpenseRowModel } from './expense-groups';

export interface ExpenseDay {
  date: IsoDate;
  rows: ExpenseRowModel[];
}
export interface ExpenseSchedule {
  /** What is charged on a day of the stretch being read, in the order of the days. */
  days: ExpenseDay[];
  /** Yearly expenses whose day is not in it, with the day they come next, or null when it was never given. */
  yearly: (ExpenseRowModel & { next: IsoDate | null })[];
  /** Monthly expenses whose day was never given. */
  undated: ExpenseRowModel[];
  /** Part of the month, with no charge left in it: they end before their day comes, or began after it. */
  done: ExpenseRowModel[];
  /** They start after the stretch being read. */
  later: Expense[];
}

/** The longest a monthly charge keeps you waiting: from 31 January on, that of the 30th is on 28 February. */
const MONTH_AHEAD = 31;

/**
 * Pure: the month's expenses by the day they are charged, each of them once.
 *
 * The current month answers "what do I pay next", so it does not stop at its
 * own last day: an expense stands on its next charge, and on the 27th the rent
 * of the 1st is four rows down rather than among the days gone by. Any other
 * month is read by its own days.
 */
export function scheduleExpenses(
  rows: readonly ExpenseRowModel[],
  upcoming: readonly Expense[],
  { today, month }: { today: IsoDate; month: IsoDate },
): ExpenseSchedule {
  const now = firstOfMonth(month) === firstOfMonth(today);
  const [from, to] = now
    ? [today, addDays(today, MONTH_AHEAD)]
    : [firstOfMonth(month), lastOfMonth(month)];
  const chargeOf = (e: Expense) => occurrencesBetween(e, from, to)[0]?.date;

  const byDay = new Map<IsoDate, ExpenseRowModel[]>();
  const out: ExpenseSchedule = { days: [], yearly: [], undated: [], done: [], later: [] };
  const place = (row: ExpenseRowModel, date: IsoDate) =>
    byDay.set(date, [...(byDay.get(date) ?? []), row]);

  for (const row of [...rows].sort((a, b) => a.expense.name.localeCompare(b.expense.name))) {
    const { expense } = row;
    const date = chargeOf(expense);
    if (date) place(row, date);
    else if (expense.period === 'yearly')
      out.yearly.push({
        ...row,
        next: occurrencesBetween(expense, today, addDays(today, 366))[0]?.date ?? null,
      });
    else if (expense.billingDay === null) out.undated.push(row);
    else out.done.push(row);
  }
  for (const expense of upcoming) {
    const date = now ? chargeOf(expense) : undefined;
    if (date) place({ expense, monthly: monthlyAmount(expense) }, date);
    else out.later.push(expense);
  }
  /* The one that comes first is the one to put money by for; without a day it comes last. */
  out.yearly.sort((a, b) => (a.next ?? '9999').localeCompare(b.next ?? '9999'));
  out.days = [...byDay]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, of]) => ({ date, rows: of }));
  return out;
}
