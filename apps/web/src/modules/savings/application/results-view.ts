import {
  Money,
  addMonths,
  compareMonths,
  type Currency,
  type MonthResult,
  type SavingsSummary,
  type YearMonth,
} from '@magermoney/domain';

/**
 * What a month's slot on the chart says when it has no bar: the month is not
 * closed yet, it is the first month (there is nothing before it to compare
 * with), or it cannot be shown in the display currency. A month that has a
 * Saved is `saved`, whatever its sign.
 */
export type SlotState = 'saved' | 'open' | 'start' | 'notConvertible';

export interface ResultsSlot {
  month: YearMonth;
  saved: Money | null;
  /** Saved has the rate moves inside: drawn hatched, and said so to a screen reader. */
  hatched: boolean;
  state: SlotState;
}

export interface MonthRow {
  result: MonthResult;
  /** The very first Snapshot: the point counting starts from, never a Saved of its own. */
  start: boolean;
}

export interface YearGroup {
  year: number;
  /** Σ the year's known Saved; null while the year has none. */
  total: Money | null;
  /** Months of the year left out of `total` because the display currency cannot show them. */
  partial: number;
  /** Some month's Saved in `total` leaves out accounts that had no frozen rate. */
  unpriced: boolean;
  /** Newest first. */
  months: MonthRow[];
}

export interface ResultsView {
  /** Twelve, January first, for the summary's year. */
  slots: ResultsSlot[];
  /** Newest year first. */
  groups: YearGroup[];
  /** The summary year's months that its sum leaves out (`partial` of that year). */
  notConvertible: number;
  /** The summary year's results, for the names of what they could not price. */
  ofYear: MonthResult[];
  /** The latest month is December: the forecast is the year's actual end, not an estimate. */
  yearDone: boolean;
}

const stateOf = (r: MonthResult, start: boolean): SlotState => {
  if (r.saved) return 'saved';
  if (start) return 'start';
  return 'notConvertible';
};

/**
 * The Итоги screen's arrangement of the month results (ascending, as
 * `monthResults` gives them) and their summary: the chart's slots, the months by
 * year, and what the year's sum leaves out.
 *
 * A month without a Saved is never counted as zero. The first month has none
 * by design; any other month without one is a month the display currency
 * cannot show (a sheet month outside USD/EUR/RUB, or frozen rates without the
 * currency), and the sums say how many they left out.
 */
export function resultsView(
  results: readonly MonthResult[],
  summary: SavingsSummary,
  display: Currency,
): ResultsView {
  const first = results[0];
  const isStart = (r: MonthResult) => r === first;

  const byYear = new Map<number, MonthResult[]>();
  for (const r of results) byYear.set(r.month.year, [...(byYear.get(r.month.year) ?? []), r]);

  const groups = [...byYear.entries()]
    .sort(([a], [b]) => b - a)
    .map(([year, months]): YearGroup => {
      const known = months.flatMap((r) => (r.saved ? [r.saved] : []));
      return {
        year,
        total: known.length
          ? known.reduce((sum, m) => sum.add(m)._unsafeUnwrap(), Money.of(0, display))
          : null,
        partial: months.filter((r) => !r.saved && !isStart(r)).length,
        unpriced: months.some((r) => r.saved !== null && r.unconvertible.accounts.length > 0),
        months: [...months]
          .sort((a, b) => compareMonths(b.month, a.month))
          .map((result) => ({ result, start: isStart(result) })),
      };
    });

  const ofYear = byYear.get(summary.year) ?? [];
  const slots = summary.bars.map((bar, i): ResultsSlot => {
    const month = addMonths({ year: summary.year, month: 1 }, i);
    const r = ofYear.find((x) => compareMonths(x.month, month) === 0);
    return {
      month,
      saved: bar.saved,
      hatched: bar.includesRevaluation,
      state: r ? stateOf(r, isStart(r)) : 'open',
    };
  });

  const latest = results.at(-1);
  return {
    slots,
    groups,
    notConvertible: groups.find((g) => g.year === summary.year)?.partial ?? 0,
    ofYear,
    yearDone: latest?.month.month === 12,
  };
}
