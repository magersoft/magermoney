import { addMonths, compareMonths, type YearMonth } from './calendar.js';
import type { Currency } from './currency.js';
import { exact, exactSum } from './exact.js';
import { Money } from './money.js';
import type { MonthResult } from './month-result.js';

/** One month of the year on the Итоги chart. An empty slot (`saved: null`) is a month not closed yet, or one with no known Saved. */
export interface SummaryBar {
  month: YearMonth;
  saved: Money | null;
  /** The month's Saved has rate moves inside: drawn hatched, counted in the footnote. */
  includesRevaluation: boolean;
}

export interface SavingsSummary {
  year: number;
  /** Σ the year's known Saved; null while the year has none. */
  soFar: Money | null;
  /** `soFar` over the months with a known Saved; months without one are not counted as zero. */
  average: Money | null;
  /** "По факту": the latest capital plus the average for each month left in the year. An estimate, not a promise. */
  forecast: Money | null;
  /** Always twelve, January first. */
  bars: SummaryBar[];
  /** How many of the year's months include rate moves (decision 13). */
  withRevaluation: number;
}

/** What the summary reads of a month: no Inflows, so it can be had from the Snapshots alone. */
type Summed = Pick<MonthResult, 'month' | 'capital' | 'saved' | 'includesRevaluation'>;

/**
 * The year of the latest closed month, summed up for Итоги (spec §3,
 * "Summary"). Months with a known Saved count, the rest leave an empty bar:
 * the first Snapshot, a legacy month that cannot be shown in the display
 * currency, a month not closed yet. A month whose Saved includes rate moves
 * counts with the others and is flagged.
 */
export function savingsSummary(
  results: readonly Summed[],
  display: Currency,
): SavingsSummary | null {
  let latest: Summed | null = null;
  for (const r of results) if (!latest || compareMonths(r.month, latest.month) > 0) latest = r;
  if (!latest) return null;

  const year = latest.month.year;
  const ofYear = results.filter((r) => r.month.year === year);
  const bars = Array.from({ length: 12 }, (_, i): SummaryBar => {
    const month = addMonths({ year, month: 1 }, i);
    const r = ofYear.find((x) => x.month.month === month.month);
    return { month, saved: r?.saved ?? null, includesRevaluation: r?.includesRevaluation ?? false };
  });

  const known = bars.flatMap((b) => (b.saved ? [b.saved.amount] : []));
  const soFar = known.length ? Money.of(exactSum(known), display) : null;
  // the only division the summary makes, at Money's own precision: an average is a quotient anyway
  const average = soFar && Money.of(soFar.amount.div(known.length), display);
  const monthsLeft = 12 - latest.month.month;
  const forecast =
    average && latest.capital
      ? Money.of(exact(average.amount).times(monthsLeft).plus(latest.capital.amount), display)
      : null;
  return {
    year,
    soFar,
    average,
    forecast,
    bars,
    withRevaluation: ofYear.filter((r) => r.includesRevaluation).length,
  };
}
