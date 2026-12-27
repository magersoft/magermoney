import {
  addMonths,
  compareMonths,
  savingsSummary,
  type Currency,
  type Money,
  type YearMonth,
} from '@magermoney/domain';
import type { SavedMonth } from '@/modules/snapshots';

/**
 * What a month's slot on the chart says when it has no bar: the month is not
 * closed yet, it is the first month (there is nothing before it to compare
 * with), or it cannot be shown in the display currency. A month that has a
 * Saved is `saved`, whatever its sign.
 */
export type SlotState = 'saved' | 'open' | 'start' | 'notConvertible';

export interface MonthRow extends SavedMonth {
  state: Exclude<SlotState, 'open'>;
  /** It put the most aside of its year. */
  best: boolean;
}

export interface ResultsSlot {
  month: YearMonth;
  state: SlotState;
  /** Null for a month nobody recorded. */
  row: MonthRow | null;
}

export interface YearTotal {
  year: number;
  /** Σ the year's known Saved; null while the year has none. */
  total: Money | null;
  /** Months of the year left out of `total` because the display currency cannot show them. */
  partial: number;
  /** Some month's Saved in `total` leaves out accounts that had no frozen rate. */
  unpriced: boolean;
}

/** What is on the accounts when the year ends: all the money there is, never what was put aside. */
export type YearEnd =
  | { kind: 'estimate'; amount: Money }
  /** The last month on record of a year that is over: December, or the one that stands for it. */
  | { kind: 'actual'; amount: Money; month: YearMonth }
  | { kind: 'none'; why: 'first' | 'currency' };

export interface ResultsView {
  /** Newest year first. */
  years: YearTotal[];
  /** The month being read. The rest is about its year. */
  month: MonthRow;
  year: number;
  soFar: Money | null;
  average: Money | null;
  /** How many of the year's months have the rate moves inside. */
  withRates: number;
  /**
   * What the year is called. «Отложено» as soon as one month of it has a Saved apart from the
   * rates, with the others marked; a year where no month has one only knows how much it changed.
   */
  named: 'saved' | 'changed';
  /** The year's months its sum leaves out. */
  notConvertible: number;
  /** The accounts the year's sum leaves out for want of a frozen rate. */
  unpriced: string[];
  end: YearEnd;
  /** Twelve, January first. */
  slots: ResultsSlot[];
  /** Newest first. */
  rows: MonthRow[];
}

function chosen(months: readonly SavedMonth[], asked: YearMonth | null): SavedMonth | undefined {
  if (!asked) return months.at(-1);
  return (
    months.find((m) => compareMonths(m.month, asked) === 0) ??
    months.findLast((m) => m.month.year === asked.year) ??
    months.at(-1)
  );
}

/**
 * The month that put the most aside; none where nobody did, where there is only one to look at,
 * or where two read the same: neither is the most then, and their bars say they are equal.
 */
function mostSaved(months: readonly SavedMonth[]): SavedMonth | null {
  const [top, next] = months
    .flatMap((m) => (m.saved ? [{ m, amount: m.saved.round().amount }] : []))
    .sort((a, b) => b.amount.comparedTo(a.amount));
  return top && next && top.amount.greaterThan(0) && !top.amount.equals(next.amount) ? top.m : null;
}

/**
 * Итоги, arranged: `months` ascending, as `useSavingsHistory` gives them, and
 * the one asked for by the address. Everything is about one year, the year of
 * the month being read, so ten years are as long to look at as one.
 *
 * A month without a Saved is never counted as zero. The first month has none
 * by design; any other month without one is a month the display currency
 * cannot show (a sheet month outside USD/EUR/RUB, or frozen rates without the
 * currency), and the sums say how many they left out.
 */
export function resultsView(
  months: readonly SavedMonth[],
  display: Currency,
  asked: YearMonth | null,
): ResultsView | null {
  const month = chosen(months, asked);
  const latest = months.at(-1);
  if (!month || !latest) return null;

  const stateOf = (m: SavedMonth) =>
    m.saved ? 'saved' : m === months[0] ? 'start' : 'notConvertible';
  const totalOf = (year: number) => {
    const ofYear = months.filter((m) => m.month.year === year);
    const summary = savingsSummary(ofYear, display)!;
    return {
      ofYear,
      summary,
      total: {
        year,
        total: summary.soFar,
        partial: ofYear.filter((m) => stateOf(m) === 'notConvertible').length,
        unpriced: ofYear.some((m) => m.saved !== null && m.unpriced.length > 0),
      },
    };
  };

  const year = month.month.year;
  const { ofYear, summary, total } = totalOf(year);
  const best = mostSaved(ofYear);
  const row = (m: SavedMonth): MonthRow => ({
    ...m,
    state: stateOf(m),
    best: m === best,
  });
  const rows = ofYear.map(row);

  const last = ofYear.at(-1)!;
  const over = last.month.month === 12 || latest.month.year > year;
  const end = (): YearEnd => {
    if (!last.capital) return { kind: 'none', why: 'currency' };
    if (over) return { kind: 'actual', amount: last.capital, month: last.month };
    if (summary.forecast) return { kind: 'estimate', amount: summary.forecast };
    return { kind: 'none', why: total.partial > 0 ? 'currency' : 'first' };
  };

  return {
    years: [...new Set(months.map((m) => m.month.year))]
      .reverse()
      .map((y) => (y === year ? total : totalOf(y).total)),
    month: rows[ofYear.indexOf(month)]!,
    year,
    soFar: summary.soFar,
    average: summary.average,
    withRates: summary.withRevaluation,
    named:
      summary.withRevaluation > 0 && ofYear.every((m) => !m.saved || m.includesRevaluation)
        ? 'changed'
        : 'saved',
    notConvertible: total.partial,
    unpriced: [...new Set(ofYear.flatMap((m) => (m.saved ? m.unpriced : [])))],
    end: end(),
    slots: summary.bars.map((_, i): ResultsSlot => {
      const at = addMonths({ year, month: 1 }, i);
      const own = rows.find((r) => compareMonths(r.month, at) === 0) ?? null;
      return { month: at, state: own?.state ?? 'open', row: own };
    }),
    rows: rows.reverse(),
  };
}
