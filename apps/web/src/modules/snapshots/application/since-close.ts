import {
  addMonths,
  Money,
  monthResult,
  previewSnapshot,
  RateHistory,
  snapshotCapital,
  type Account,
  type Currency,
  type CurrencyRegistry,
  type IsoDate,
  type Rate,
  type Snapshot,
  type YearMonth,
} from '@magermoney/domain';

/** How the money in the accounts moved since the latest Snapshot, in the display currency. */
export interface SinceClose {
  month: YearMonth;
  /** The day of that close; null for an older month from the sheet. */
  takenOn: IsoDate | null;
  before: Money;
  now: Money;
  change: Money;
  /**
   * What was put aside and what the rates did; they add up to `change`. Null
   * after a month from the sheet, which froze no rates to split it by.
   */
  parts: { saved: Money; rates: Money } | null;
  /** Every Snapshot's capital, oldest first, where the display currency can show it. */
  closes: Money[];
  /** An account without a rate is left out of the parts. */
  incomplete: boolean;
}

/**
 * The answer to "is there more than last time, and why". It is the result the
 * close would show if the month were closed now (`monthResult` over
 * `previewSnapshot`), so Home and the close's second step can never disagree.
 * Null before the first Snapshot, or when the display currency cannot show it.
 */
export function sinceClose(input: {
  snapshots: readonly Snapshot[];
  accounts: readonly Account[];
  rates: readonly Rate[];
  today: IsoDate;
  display: Currency;
  registry: CurrencyRegistry;
}): SinceClose | null {
  const { snapshots, display, registry } = input;
  const previous = snapshots.at(-1);
  if (!previous) return null;
  const result = monthResult({
    previous,
    current: previewSnapshot({
      month: addMonths(previous.month, 1),
      today: input.today,
      accounts: input.accounts,
      rates: input.rates,
      plannedOutgoUsd: null,
      comment: null,
    }),
    inflows: [],
    history: new RateHistory([], registry),
    display,
    registry,
  });
  const before = snapshotCapital(previous, display, registry).total;
  const { saved, revaluation, capital } = result;
  if (!before || !saved || !capital) return null;
  return {
    month: previous.month,
    takenOn: previous.takenOn,
    before,
    now: capital,
    change: revaluation ? saved.add(revaluation)._unsafeUnwrap() : saved,
    parts: revaluation ? { saved, rates: revaluation } : null,
    closes: snapshots.flatMap((s) => snapshotCapital(s, display, registry).total ?? []),
    incomplete: result.unconvertible.accounts.length > 0,
  };
}
