import type { CurrencyRegistry } from './currency.js';
import type { IsoDate, Rate, RateSource } from './rate.js';
import { RateTable } from './rate-table.js';

/** What the pick rule reads of a rate row. The API's rows carry more, and get them back untouched. */
export interface RateRowLike {
  base: string;
  date: IsoDate;
  source: RateSource;
}

/** `a` takes the place of `b`: a newer day, or the same day and the person's own rate over the loaded one. */
const beats = (a: RateRowLike, b: RateRowLike) =>
  a.date > b.date || (a.date === b.date && a.source === 'manual' && b.source === 'api');

/**
 * The rate in force on `date`, one row per base: the newest row dated on or
 * before it, and on the same day a manual row over an api one. The one rule
 * for "which rate", shared by the API's `/rates` and every day of a
 * `RateHistory`. A base with no row by then is left out, never zero.
 */
export function pickRatesOn<T extends RateRowLike>(rows: readonly T[], date: IsoDate): T[] {
  const best = new Map<string, T>();
  for (const r of rows) {
    if (r.date > date) continue;
    const cur = best.get(r.base);
    if (!cur || beats(r, cur)) best.set(r.base, r);
  }
  return [...best.values()];
}

/**
 * Rates across a period, asked one day at a time. The rows should reach back
 * to the newest one before the period, or its first days know only USD.
 */
export class RateHistory {
  private readonly rows: readonly Rate[];
  constructor(
    rows: readonly Rate[],
    private readonly registry: CurrencyRegistry,
  ) {
    this.rows = [...rows];
  }

  /** The table in force on `date`, dated that day. */
  tableOn(date: IsoDate): RateTable {
    return new RateTable(date, pickRatesOn(this.rows, date), this.registry);
  }
}
