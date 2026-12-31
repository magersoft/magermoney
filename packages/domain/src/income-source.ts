import Decimal from 'decimal.js';
import { isActiveOn, type ActivePeriod } from './active-period.js';
import { addDays, clampDay, daysBetween, monthsTouching } from './calendar.js';
import { Money } from './money.js';
import type { IsoDate } from './rate.js';

/** A recurring origin of income. `grossAmount` is what it pays per month before tax and commission. */
export interface IncomeSource extends ActivePeriod {
  id: string;
  name: string;
  grossAmount: Money;
  /** 0 ≤ rate < 1 */
  taxRate: Decimal;
  /** 0 ≤ rate < 1, taken from what is left after tax. */
  commissionRate: Decimal;
  /** Days of the month, 1..31. Empty = irregular: planned per month, never on the calendar. */
  payDays: number[];
  /** Every scheduled payment through this date has already arrived. */
  paidThrough?: IsoDate | null;
  isPrimary: boolean;
  /** Recorded for annual history only. Absent in older lists. */
  separate?: boolean;
  defaultAccountId: string | null;
}

export interface Payout {
  marked?: true;
  date: IsoDate;
  amount: Money;
}

/** How far ahead `nextPayday` looks: two full months always contain the next pay day of a monthly schedule. */
export const PAYDAY_LOOKAHEAD_DAYS = 62;

/**
 * gross × (1 − tax) × (1 − commission), rounded to the currency scale. Derived, never stored.
 * The gross is rounded first, as it is shown: with a part of a cent in it the net
 * could be the larger of the two.
 */
export function netMonthly(
  s: Pick<IncomeSource, 'grossAmount' | 'taxRate' | 'commissionRate'>,
): Money {
  return s.grossAmount
    .round()
    .multiply(new Decimal(1).minus(s.taxRate))
    .multiply(new Decimal(1).minus(s.commissionRate))
    .round();
}

/**
 * The expected payouts dated inside `[from, to]`. Each month pays `netMonthly`
 * in equal parts rounded down, one per pay day; the month's last part absorbs the
 * remainder, so a full month always sums to `netMonthly` exactly. A pay day
 * beyond the month's length falls on its last day, and two pay days that land
 * on the same date stay two payouts. Dates outside the active period are dropped.
 */
export function scheduledPayouts(s: IncomeSource, from: IsoDate, to: IsoDate): Payout[] {
  if (s.separate || s.payDays.length === 0) return [];
  const days = [...s.payDays].sort((a, b) => a - b);
  const net = netMonthly(s);
  const part = Money.of(
    net.amount.div(days.length).toDecimalPlaces(net.currency.scale, Decimal.ROUND_DOWN),
    net.currency,
  );
  const lastPart = Money.of(net.amount.minus(part.amount.times(days.length - 1)), net.currency);
  const payouts: Payout[] = [];
  for (const { year, month } of monthsTouching(from, to)) {
    days.forEach((day, i) => {
      const date = clampDay(year, month, day);
      if (date < from || date > to || !isActiveOn(s, date)) return;
      const payout: Payout = { date, amount: i === days.length - 1 ? lastPart : part };
      if (s.paidThrough && date <= s.paidThrough) payout.marked = true;
      payouts.push(payout);
    });
  }
  return payouts;
}

/** Only outstanding dates appear on the calendar. Receipt matching still needs the full schedule. */
export function payoutsBetween(s: IncomeSource, from: IsoDate, to: IsoDate): Payout[] {
  return scheduledPayouts(s, from, to).filter((p) => !p.marked);
}

/** A primary without an upcoming pay day cannot set the countdown. Ties keep list order. */
export function paydayChoice(
  sources: readonly IncomeSource[],
  today: IsoDate,
  due = (s: IncomeSource, to: IsoDate) =>
    payoutsBetween(s, s.paidThrough && s.paidThrough > today ? s.paidThrough : today, to)[0]?.date,
) {
  let nearest: { source: IncomeSource; date: IsoDate } | null = null;
  for (const source of sources) {
    if (source.separate || !source.payDays.length) continue;
    const start = source.paidThrough && source.paidThrough > today ? source.paidThrough : today;
    const date = due(source, addDays(start, PAYDAY_LOOKAHEAD_DAYS));
    if (!date) continue;
    if (source.isPrimary) return { source, date };
    if (!nearest || date < nearest.date) nearest = { source, date };
  }
  return nearest;
}

export function nextPayday(sources: readonly IncomeSource[], today: IsoDate): IsoDate | null {
  return paydayChoice(sources, today)?.date ?? null;
}

/** Whole days until payday; 0 when payday is today. */
export function daysToPayday(sources: readonly IncomeSource[], today: IsoDate): number | null {
  const next = nextPayday(sources, today);
  return next === null ? null : daysBetween(today, next);
}

/** What may be spent per day until payday. Payday today still counts as one day, so nothing divides by zero. */
export function perDay(available: Money, days: number): Money {
  return Money.of(available.amount.div(Math.max(days, 1)), available.currency).round();
}
