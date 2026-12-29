import {
  addDays,
  firstOfMonth,
  lastOfMonth,
  occurrencesBetween,
  type Expense,
  type IsoDate,
} from '@magermoney/domain';
import type { ExpenseRowModel } from './expense-groups';

export interface ExpenseDay {
  date: IsoDate;
  rows: ExpenseRowModel[];
}
/** An expense with the day it is charged next, or null when that day was never given. */
export type DatedExpense = ExpenseRowModel & { next: IsoDate | null };

export interface ExpenseSchedule {
  /**
   * What is charged on a day of the stretch being read, in the order of the days.
   * In the current month that takes in what starts by its charge: no total has it yet.
   */
  days: ExpenseDay[];
  /** Yearly expenses whose day is not in it. */
  yearly: DatedExpense[];
  /** Monthly expenses whose day was never given. */
  undated: ExpenseRowModel[];
  /** They began in the month after their day had passed, so the first charge is in the next one. */
  first: DatedExpense[];
  /** They end before their day comes: part of the plan, and never charged again. */
  done: ExpenseRowModel[];
  /** Not started yet and not among the days, the nearest first. `next` is their first charge. */
  later: DatedExpense[];
}

/** The longest a monthly charge keeps you waiting: from 31 January on, that of the 30th is on 28 February. */
const MONTH_AHEAD = 31;
/** The longest a yearly one does. */
const YEAR_AHEAD = 366;

const latest = (...days: IsoDate[]) => days.reduce((a, b) => (a > b ? a : b));
/** Its first charge from that day on. */
export const chargeFrom = (e: Expense, from: IsoDate) =>
  occurrencesBetween(e, from, addDays(from, YEAR_AHEAD))[0]?.date ?? null;
const hasDay = (e: Expense) =>
  e.billingDay !== null && (e.period === 'monthly' || e.billingMonth !== null);

/**
 * Pure: the month's expenses by the day they are charged, each of them once.
 *
 * The current month answers "what do I pay next", so it does not stop at its
 * own last day: an expense stands on its next charge, and on the 27th the rent
 * of the 1st is four rows down rather than among the days gone by. Any other
 * month is read by its own days.
 *
 * What has not started by today is in no total, but a near charge of it is still
 * the next thing to pay, as it is on Home: it stands on its day, and the row
 * says the total has it not.
 */
export function scheduleExpenses(
  rows: readonly ExpenseRowModel[],
  upcoming: readonly ExpenseRowModel[],
  { today, month }: { today: IsoDate; month: IsoDate },
): ExpenseSchedule {
  const now = firstOfMonth(month) === firstOfMonth(today);
  const [from, to] = now
    ? [today, addDays(today, MONTH_AHEAD)]
    : [firstOfMonth(month), lastOfMonth(month)];

  const byDay = new Map<IsoDate, ExpenseRowModel[]>();
  const out: ExpenseSchedule = {
    days: [],
    yearly: [],
    undated: [],
    first: [],
    done: [],
    later: [],
  };

  const waiting = new Set(upcoming);
  for (const row of [...rows, ...upcoming].sort((a, b) =>
    a.expense.name.localeCompare(b.expense.name),
  )) {
    const { expense } = row;
    const date = occurrencesBetween(expense, from, to)[0]?.date;
    if (date) {
      byDay.set(date, [...(byDay.get(date) ?? []), row]);
      waiting.delete(row);
    } else if (waiting.has(row)) continue;
    else if (!hasDay(expense)) {
      if (expense.period === 'yearly') out.yearly.push({ ...row, next: null });
      else out.undated.push(row);
    } else {
      const yearly = expense.period === 'yearly';
      const next = chargeFrom(
        expense,
        yearly ? latest(from, today, expense.activeFrom) : addDays(to, 1),
      );
      if (next) out[yearly ? 'yearly' : 'first'].push({ ...row, next });
      else out.done.push(row);
    }
  }
  out.later = [...waiting].map((row) => ({
    ...row,
    next: chargeFrom(row.expense, row.expense.activeFrom),
  }));
  /* The one that comes first is the one to put money by for; without a day it comes last. */
  out.yearly.sort((a, b) => (a.next ?? '9999').localeCompare(b.next ?? '9999'));
  out.days = [...byDay]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, of]) => ({ date, rows: of }));
  return out;
}
