import type { IsoDate } from './rate.js';

/**
 * Calendar arithmetic on `YYYY-MM-DD` strings. Everything goes through
 * `Date.UTC`, so the answer never depends on the machine's time zone, and two
 * IsoDates compare correctly with `<` and `>` as plain strings.
 */
export interface YearMonth {
  year: number;
  /** 1..12 */
  month: number;
}

const DAY_MS = 86_400_000;
const pad = (n: number, width: number) => String(n).padStart(width, '0');

export function parseIso(d: IsoDate): {
  year: number;
  month: number;
  day: number;
} {
  const [year, month, day] = d.split('-').map(Number) as [number, number, number];
  return { year, month, day };
}

export function toIso(year: number, month: number, day: number): IsoDate {
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

const toUtc = (d: IsoDate): number => {
  const { year, month, day } = parseIso(d);
  return Date.UTC(year, month - 1, day);
};

/** Day 0 of the next month is the last day of this one. */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** A day beyond the month's length falls on the month's last day: the 31st in February is the 28th or 29th. */
export function clampDay(year: number, month: number, day: number): IsoDate {
  return toIso(year, month, Math.min(day, daysInMonth(year, month)));
}

export function addDays(d: IsoDate, n: number): IsoDate {
  return new Date(toUtc(d) + n * DAY_MS).toISOString().slice(0, 10);
}

/** `to − from` in whole days; negative when `to` is earlier. */
export function daysBetween(from: IsoDate, to: IsoDate): number {
  return Math.round((toUtc(to) - toUtc(from)) / DAY_MS);
}

/** The Monday of the week a day is in, the day itself on a Monday. */
export function mondayOf(d: IsoDate): IsoDate {
  return addDays(d, -((new Date(toUtc(d)).getUTCDay() + 6) % 7));
}

/**
 * `from`…`to` (both included) cut into consecutive pieces of at most
 * `maxDays` days each, oldest first: for a request whose period has a limit.
 * Empty when `from` is after `to`.
 */
export function splitPeriod(
  from: IsoDate,
  to: IsoDate,
  maxDays: number,
): { from: IsoDate; to: IsoDate }[] {
  const pieces: { from: IsoDate; to: IsoDate }[] = [];
  for (let start = from; daysBetween(start, to) >= 0;) {
    const end = daysBetween(start, to) < maxDays ? to : addDays(start, maxDays - 1);
    pieces.push({ from: start, to: end });
    start = addDays(end, 1);
  }
  return pieces;
}

export function firstOfMonth(d: IsoDate): IsoDate {
  const { year, month } = parseIso(d);
  return toIso(year, month, 1);
}

export function lastOfMonth(d: IsoDate): IsoDate {
  const { year, month } = parseIso(d);
  return toIso(year, month, daysInMonth(year, month));
}

/** Every month the inclusive range touches, in order; empty when `from` is after `to`. */
export function monthsTouching(from: IsoDate, to: IsoDate): YearMonth[] {
  if (from > to) return [];
  const end = parseIso(to);
  let { year, month } = parseIso(from);
  const months: YearMonth[] = [];
  while (year < end.year || (year === end.year && month <= end.month)) {
    months.push({ year, month });
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months;
}

export function monthOf(d: IsoDate): YearMonth {
  const { year, month } = parseIso(d);
  return { year, month };
}

/** `n` months later, or earlier when `n` is negative. */
export function addMonths(m: YearMonth, n: number): YearMonth {
  const index = m.year * 12 + (m.month - 1) + n;
  const year = Math.floor(index / 12);
  return { year, month: index - year * 12 + 1 };
}

/** The same day `n` months later; the month's last one where it is shorter. */
export function addMonthsToDay(d: IsoDate, n: number): IsoDate {
  const m = addMonths(monthOf(d), n);
  return clampDay(m.year, m.month, parseIso(d).day);
}

/**
 * From `from` to a day no earlier than it: the whole months, and what is left
 * over as `days` of the `of` days the next month would take. So 27 December to
 * 27 December is twelve months exactly, whatever the lengths of them.
 */
export function monthsUntil(
  from: IsoDate,
  to: IsoDate,
): { whole: number; days: number; of: number } {
  const a = parseIso(from);
  const b = parseIso(to);
  let whole = b.year * 12 + b.month - (a.year * 12 + a.month);
  if (addMonthsToDay(from, whole) > to) whole -= 1;
  const at = addMonthsToDay(from, whole);
  return {
    whole,
    days: daysBetween(at, to),
    of: daysBetween(at, addMonthsToDay(from, whole + 1)),
  };
}

/** Negative when `a` is earlier, zero for the same month, positive when later. Only the sign means anything. */
export function compareMonths(a: YearMonth, b: YearMonth): number {
  return a.year - b.year || a.month - b.month;
}

/** `YYYY-MM`, the way a month travels in URLs and JSON. */
export function monthKey(m: YearMonth): string {
  return `${pad(m.year, 4)}-${pad(m.month, 2)}`;
}

/** The month a `YYYY-MM` key names; null for anything else, a 13th month or a one-digit month included. */
export function parseMonthKey(s: string): YearMonth | null {
  const match = /^(\d{4})-(\d{2})$/.exec(s);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  return month >= 1 && month <= 12 ? { year, month } : null;
}

export function firstDayOf(m: YearMonth): IsoDate {
  return toIso(m.year, m.month, 1);
}

export function lastDayOf(m: YearMonth): IsoDate {
  return lastOfMonth(firstDayOf(m));
}

/**
 * The inflows it takes to tell which payout one of that day is: from the month
 * before to the month after, as far as there is one. For today it is the window
 * Home reads, so the list is there already, and without a connection as well.
 */
export function payoutWindow(on: IsoDate, today: IsoDate): { from: IsoDate; to: IsoDate } {
  const next = addDays(lastOfMonth(on), 1);
  return {
    from: firstOfMonth(addDays(firstOfMonth(on), -1)),
    to: lastOfMonth(next < today ? next : today),
  };
}
