import {
  addMonths,
  compareMonths,
  Money,
  monthKey,
  monthOf,
  monthResult,
  previewSnapshot,
  RateHistory,
  snapshotCapital,
  snapshotTable,
  type Account,
  type Currency,
  type CurrencyRegistry,
  type IsoDate,
  type Rate,
  type Snapshot,
  type YearMonth,
} from '@magermoney/domain';

/** The money on the accounts at the end of one month, in the display currency. */
export interface CapitalMonth {
  /** `YYYY-MM`. */
  id: string;
  month: YearMonth;
  /**
   * `closed` froze every balance and rate; `legacy` came from the sheet as a
   * total; `open` is now; `gap` has no Snapshot at all.
   */
  kind: 'closed' | 'legacy' | 'open' | 'gap';
  /** The day of the close; null for a month from the sheet, for a gap and for now. */
  takenOn: IsoDate | null;
  /** Null for a gap, and for a month the display currency cannot show. */
  total: Money | null;
  /** What each currency came to, debts below zero. Null where only the total is known. */
  held: { code: string; value: Money }[] | null;
  /** Every currency on record, by name, with nothing in it too: `held` leaves those out, and that is an amount. */
  codes: string[] | null;
  /** Against the Snapshot before it; null for the first one and next to one that cannot be shown. */
  change: Money | null;
  /** What was put aside and what the rates did; they add up to `change`. Null where nobody can tell them apart. */
  parts: { saved: Money; rates: Money } | null;
  /** The month it is measured against, when that is not the one right before. */
  against: YearMonth | null;
  /** Something had no rate and is left out. */
  incomplete: boolean;
}

/**
 * Every month from the first Snapshot to now, none skipped: a month nobody
 * wrote down is a `gap`, not a smaller month, and nothing is guessed between
 * two known ones. Now is what the close would freeze if it were made today
 * (`previewSnapshot`), so it always agrees with the close.
 */
export function capitalHistory(input: {
  /** Oldest first. */
  snapshots: readonly Snapshot[];
  accounts: readonly Account[];
  rates: readonly Rate[];
  today: IsoDate;
  display: Currency;
  registry: CurrencyRegistry;
}): CapitalMonth[] {
  const { snapshots, today, display, registry } = input;
  const latest = snapshots.at(-1);
  const thisMonth = monthOf(today);
  const next = latest ? addMonths(latest.month, 1) : thisMonth;
  const now = compareMonths(next, thisMonth) > 0 ? next : thisMonth;
  const all: Snapshot[] = [
    ...snapshots,
    previewSnapshot({
      month: now,
      today,
      accounts: input.accounts,
      rates: input.rates,
      plannedOutgoUsd: null,
      comment: null,
    }),
  ];

  const history = new RateHistory([], registry);
  const months: CapitalMonth[] = [];
  all.forEach((current, i) => {
    const previous = all[i - 1] ?? null;
    let skipped: YearMonth | null = null;
    if (previous) {
      let m = addMonths(previous.month, 1);
      if (compareMonths(m, current.month) < 0) skipped = previous.month;
      for (; compareMonths(m, current.month) < 0; m = addMonths(m, 1)) months.push(gap(m));
    }
    const result = monthResult({ previous, current, inflows: [], history, display, registry });
    const { saved, revaluation } = result;
    const isNow = i === all.length - 1;
    months.push({
      id: monthKey(current.month),
      month: current.month,
      kind: isNow ? 'open' : current.kind,
      takenOn: isNow ? null : current.takenOn,
      total: result.capital,
      ...heldIn(current, display, registry),
      change: saved && (revaluation ? saved.add(revaluation)._unsafeUnwrap() : saved),
      parts: saved && revaluation ? { saved, rates: revaluation } : null,
      against: skipped,
      incomplete: result.unconvertible.accounts.length > 0,
    });
  });
  return months;
}

const gap = (month: YearMonth): CapitalMonth => ({
  id: monthKey(month),
  month,
  kind: 'gap',
  takenOn: null,
  total: null,
  held: null,
  codes: null,
  change: null,
  parts: null,
  against: null,
  incomplete: false,
});

/** A month's money by what it was held in, at that month's own rates. */
function heldIn(
  s: Snapshot,
  display: Currency,
  registry: CurrencyRegistry,
): Pick<CapitalMonth, 'held' | 'codes'> {
  if (s.kind === 'legacy' || !snapshotCapital(s, display, registry).total)
    return { held: null, codes: null };
  const table = snapshotTable(s, registry);
  const priced = s.balances.filter((b) => table.convert(b.amount, display.code).isOk());
  const sums = new Map<string, Money>();
  for (const { amount } of priced) {
    if (amount.isZero()) continue;
    const { code } = amount.currency;
    table.convert(amount, display.code).map((value) => {
      const sofar = sums.get(code);
      sums.set(code, sofar ? sofar.add(value)._unsafeUnwrap() : value);
    });
  }
  return {
    held: [...sums].map(([code, value]) => ({ code, value })),
    codes: [...new Set(priced.map((b) => b.amount.currency.code))].sort(),
  };
}
