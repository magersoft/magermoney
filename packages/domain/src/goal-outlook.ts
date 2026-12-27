import Decimal from 'decimal.js';
import type { Account } from './account.js';
import {
  addDays,
  addMonths,
  addMonthsToDay,
  daysBetween,
  lastDayOf,
  monthsUntil,
  type YearMonth,
} from './calendar.js';
import type { Currency } from './currency.js';
import { exact, exactSum } from './exact.js';
import { goalReached, type Goal, type GoalProgress } from './goal.js';
import { Money } from './money.js';
import type { IsoDate } from './rate.js';
import type { RateTable } from './rate-table.js';

/** The balances written for one linked Account, oldest first. */
export interface FundingJournal {
  currency: Currency;
  entries: readonly { day: IsoDate; amount: string }[];
}

/** What a Goal's Accounts held when a month ended, in the Goal's currency at one day's rates. */
export interface FundedMonth {
  month: YearMonth;
  /** The Accounts whose balance is known; null before any is. */
  total: Money | null;
  /** Every Account is in `total`. Only such months are compared with each other. */
  complete: boolean;
  /** Some Account had a balance by then and has no rate today, so it is not in `total`. */
  unpriced: boolean;
  /** One of those is a debt: how much it takes back is not known, so neither is whether `total` is enough. */
  owing: boolean;
  /** `total` by the currency the money is in. */
  held: { code: string; value: Money }[];
}

/**
 * One rate table prices every month, today's: the change between two months is
 * then money put in or taken out, and never a move of the rates.
 */
export function fundedMonths(
  currency: Currency,
  journals: readonly FundingJournal[],
  table: RateTable,
  months: readonly YearMonth[],
): FundedMonth[] {
  return months.map((month) => {
    const end = lastDayOf(month);
    const parts = new Map<string, Decimal[]>();
    let known = 0;
    let unpriced = false;
    let owing = false;
    for (const { currency: own, entries } of journals) {
      const standing = entries.findLast((e) => e.day <= end);
      if (!standing) continue;
      const balance = Money.of(standing.amount, own);
      const value = table.convert(balance, currency.code);
      if (value.isErr()) {
        unpriced = true;
        owing ||= balance.amount.lt(0);
        continue;
      }
      known += 1;
      parts.set(own.code, [...(parts.get(own.code) ?? []), value.value.amount]);
    }
    const held = [...parts].map(([code, amounts]) => ({
      code,
      value: Money.of(exactSum(amounts), currency),
    }));
    return {
      month,
      total: known > 0 ? Money.of(exactSum([...parts.values()].flat()), currency) : null,
      complete: known === journals.length,
      unpriced,
      owing,
      held,
    };
  });
}

/** The window the pace is measured over, and the least there must be of it, in closings. */
export const FORECAST_WINDOW_MONTHS = 6;
export const FORECAST_MIN_MONTHS = 2;
/** How far ahead a month is still worth naming. Past it the year is not one a person plans around. */
export const FORECAST_HORIZON_YEARS = 50;

/** How a Goal's money grew. Kept as a sum and a count, so a third stays a third until it is shown. */
export interface GoalPace {
  growth: Money;
  months: number;
  /** The first and the last month it grew in. */
  from: YearMonth;
  to: YearMonth;
}

/**
 * The growth over the last closings, or null when there are too few. `months`
 * are ended ones: the one going on would count as a month without pay until
 * its pay comes. A month that does not know every Account is left out, for an
 * Account written down for the first time is not money put aside.
 */
export function goalPace(months: readonly FundedMonth[]): GoalPace | null {
  const known = months
    .slice(months.findLastIndex((m) => !m.complete || !m.total) + 1)
    .slice(-FORECAST_WINDOW_MONTHS);
  if (known.length < FORECAST_MIN_MONTHS) return null;
  const first = known[0]!;
  const last = known.at(-1)!;
  return {
    growth: Money.of(exact(last.total!.amount).minus(first.total!.amount), last.total!.currency),
    months: known.length - 1,
    from: addMonths(first.month, 1),
    to: last.month,
  };
}

/** The day is for reckoning. An estimate is no better than its month, and a screen names no more. */
export type GoalForecast =
  | { kind: 'date'; on: IsoDate }
  | {
      kind: 'none';
      reason: 'no_accounts' | 'not_enough_history' | 'not_advancing' | 'too_far';
    };

export type GoalDeadline =
  | { state: 'passed'; on: IsoDate }
  | {
      /** `unclear` is no pace to judge by. */
      state: 'onTime' | 'late' | 'unclear';
      on: IsoDate;
      /** Months, to the nearest; 0 is less than one. Null when it is not late or no month can be named. */
      lateBy: number | null;
      /** What to put aside every month to be there by the day, rounded up: less would not do. */
      needed: Money;
      /** Less than a month is left, and `needed` is all there is to go. */
      lastMonth: boolean;
    };

export type GoalOutlook =
  | { kind: 'reached'; over: Money }
  /** The accounts hold less now. Null where part of them cannot be counted. */
  | { kind: 'wasReached'; at: string; short: Money | null }
  /** The money of these Accounts is not known, so what is left is not either. */
  | { kind: 'unknown'; unconvertible: Account[]; unwritten: Account[] }
  | {
      kind: 'underway';
      /** What is still to be put aside. */
      left: Money;
      forecast: GoalForecast;
      /** The pace a month. Beside `needed` it is rounded so that the two compare as the exact ones do. */
      monthly: Money | null;
      deadline: GoalDeadline | null;
    };

/** When `left` is put aside at this pace: whole months, then days of the next one. */
function forecastOf(left: Decimal, pace: GoalPace, today: IsoDate): GoalForecast {
  const { amount: growth } = pace.growth;
  /* `gt(0)`, not `isPositive()`: decimal.js calls zero positive. */
  if (!growth.gt(0)) return { kind: 'none', reason: 'not_advancing' };
  /* Multiplied before it is divided: a pace of a third would otherwise miss a whole month by a digit. */
  const work = exact(left).times(pace.months);
  if (work.gt(exact(growth).times(FORECAST_HORIZON_YEARS * 12)))
    return { kind: 'none', reason: 'too_far' };
  const whole = work.divToInt(growth);
  const at = addMonthsToDay(today, whole.toNumber());
  const next = addMonthsToDay(today, whole.toNumber() + 1);
  const days = work.minus(whole.times(growth)).times(daysBetween(at, next)).div(growth).ceil();
  return { kind: 'date', on: addDays(at, days.toNumber()) };
}

/** Whole units are plenty to go by, and nobody puts aside cents. A whole coin can be a fortune. */
const roundTo = (amount: Decimal, currency: Currency, rounding: Decimal.Rounding) =>
  Money.of(
    amount.toDecimalPlaces(currency.kind === 'fiat' ? 0 : currency.scale, rounding),
    currency,
  );

/**
 * Whether a Goal gets there by the day its owner wants, and what it takes.
 *
 * The verdict, the forecast and the amount needed are one division read three
 * ways, so they cannot disagree: the pace is enough exactly when it is no less
 * than what is needed, which is exactly when the forecast is no later than the
 * day. Both amounts are then rounded the same way when it is enough and apart
 * when it is not, so what is shown never contradicts the verdict either.
 *
 * Nothing is invented: without a pace there is no verdict and no month, and
 * while the money of any Account is unknown there is nothing at all.
 */
export function goalOutlook(
  goal: Goal,
  progress: GoalProgress,
  /** How many Accounts fund it, the archived ones apart. */
  linked: number,
  pace: GoalPace | null,
  today: IsoDate,
): GoalOutlook {
  const { currency } = goal.target;
  const { remaining, unconvertible, unwritten } = progress;
  const counted = unconvertible.length === 0 && unwritten.length === 0;
  if (goalReached(progress))
    return {
      kind: 'reached',
      over: Money.of(
        Decimal.max(0, exact(progress.funded.amount).minus(goal.target.amount)),
        currency,
      ),
    };
  if (goal.achievedAt !== null)
    return { kind: 'wasReached', at: goal.achievedAt, short: counted ? remaining : null };
  if (!counted) return { kind: 'unknown', unconvertible, unwritten };

  const forecast: GoalForecast =
    linked === 0
      ? { kind: 'none', reason: 'no_accounts' }
      : pace === null
        ? { kind: 'none', reason: 'not_enough_history' }
        : forecastOf(remaining.amount, pace, today);
  const monthly = (rounding: Decimal.Rounding) =>
    pace && linked > 0
      ? roundTo(exact(pace.growth.amount).div(pace.months), currency, rounding)
      : null;

  const on = goal.targetDate;
  if (on === null || on < today)
    return {
      kind: 'underway',
      left: remaining,
      forecast,
      monthly: monthly(Decimal.ROUND_HALF_UP),
      deadline: on === null ? null : { state: 'passed', on },
    };

  const { whole, days, of } = monthsUntil(today, on);
  const lastMonth = whole === 0;
  const needed = lastMonth
    ? remaining
    : roundTo(
        exact(remaining.amount)
          .times(of)
          .div(whole * of + days),
        currency,
        Decimal.ROUND_CEIL,
      );
  const onTime = forecast.kind === 'date' && forecast.on <= on;
  const state =
    forecast.kind === 'none' &&
    (forecast.reason === 'no_accounts' || forecast.reason === 'not_enough_history')
      ? 'unclear'
      : onTime
        ? 'onTime'
        : 'late';
  let lateBy: number | null = null;
  if (forecast.kind === 'date' && !onTime) {
    const late = monthsUntil(on, forecast.on);
    lateBy = late.whole === 0 ? 0 : late.whole + (late.days * 2 >= late.of ? 1 : 0);
  }
  return {
    kind: 'underway',
    left: remaining,
    forecast,
    monthly: monthly(onTime ? Decimal.ROUND_CEIL : Decimal.ROUND_FLOOR),
    deadline: { state, on, lateBy, needed, lastMonth },
  };
}
