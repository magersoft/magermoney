import type Decimal from 'decimal.js';
import {
  addDays,
  addMonths,
  compareMonths,
  firstDayOf,
  monthOf,
  type YearMonth,
} from './calendar.js';
import type { Currency, CurrencyRegistry } from './currency.js';
import { exactSum } from './exact.js';
import { Money } from './money.js';
import type { IsoDate, Rate } from './rate.js';
import { RateTable } from './rate-table.js';

/** What one Account held when the month was closed, in its own currency. */
export interface SnapshotBalance {
  accountId: string;
  amount: Money;
}

/** A month closed in the app: every active Account's balance and every rate of that day, frozen by the server. */
export interface ClosedSnapshot {
  id: string;
  month: YearMonth;
  kind: 'closed';
  takenOn: IsoDate;
  balances: SnapshotBalance[];
  /** Every rate visible on `takenOn`, all dated that day. */
  rates: Rate[];
  /** The month's Planned monthly outgo in USD, frozen at the close; null when nothing was planned. */
  plannedOutgoUsd: Decimal | null;
  comment: string | null;
}

/** A month imported from the spreadsheet: only the totals the sheet typed, so it cannot be re-derived in another currency. */
export interface LegacySnapshot {
  id: string;
  month: YearMonth;
  kind: 'legacy';
  /** Known only for the last imported row: the day the owner wrote it down. */
  takenOn: IsoDate | null;
  /** USD, EUR and RUB, as typed in the sheet. */
  totals: Money[];
  comment: string | null;
}

export type Snapshot = ClosedSnapshot | LegacySnapshot;

/** The days whose Inflows belong to a closed month, both ends inclusive. Empty when `from` is after `to`. */
export interface CloseWindow {
  from: IsoDate;
  to: IsoDate;
}

export const LEGACY_CURRENCIES = ['USD', 'EUR', 'RUB'] as const;

/**
 * The month that can be closed now: the one after the latest Snapshot, or
 * last month when nothing has been closed yet. Null while that month is still
 * running, so it is never the current month, a future one, or one that
 * already has a Snapshot. Closing late leaves the earliest unclosed month
 * first in line: months are closed one at a time, in order.
 */
export function closableMonth(snapshots: readonly Snapshot[], today: IsoDate): YearMonth | null {
  const current = monthOf(today);
  let latest: YearMonth | null = null;
  for (const s of snapshots) if (!latest || compareMonths(s.month, latest) > 0) latest = s.month;
  const next = latest ? addMonths(latest, 1) : addMonths(current, -1);
  return compareMonths(next, current) < 0 ? next : null;
}

/**
 * The span whose Inflows belong to `month` when it is closed on `takenOn`:
 * from the day after the previous Snapshot was taken, or from the first of the
 * month when the previous one has no day (an older legacy row) or there is
 * none, up to `takenOn`. Consecutive closes leave no gap and no overlap; two
 * closes on one day leave the second window empty.
 */
export function closeWindow(
  previous: Snapshot | null,
  month: YearMonth,
  takenOn: IsoDate,
): CloseWindow {
  const from = previous?.takenOn ? addDays(previous.takenOn, 1) : firstDayOf(month);
  return { from, to: takenOn };
}

/** The frozen rates as a table dated the day the Snapshot was taken. */
export function snapshotTable(s: ClosedSnapshot, registry: CurrencyRegistry): RateTable {
  return new RateTable(s.takenOn, s.rates, registry);
}

export interface SnapshotCapital {
  /** Null when the Snapshot cannot be shown in the display currency at all. */
  total: Money | null;
  /** Accounts whose currency the frozen rates cannot price, left out of `total` (never counted as zero). */
  unconvertible: string[];
}

/**
 * Everything a Snapshot holds, in `display`.
 *
 * - Closed: every balance at the Snapshot's own frozen rates. When those
 *   rates do not hold the display currency (added to the switch after the
 *   close), `total` is null. Accounts already in that currency would need no
 *   rate, but a total of only them would read as the whole capital.
 * - Legacy: the total the sheet typed in `display`, when it is one of the
 *   three; otherwise null (ADR 0005: the screen says it cannot convert).
 */
export function snapshotCapital(
  s: Snapshot,
  display: Currency,
  registry: CurrencyRegistry,
): SnapshotCapital {
  if (s.kind === 'legacy') {
    const typed = s.totals.find((t) => t.currency.code === display.code);
    return { total: typed ?? null, unconvertible: [] };
  }
  const table = snapshotTable(s, registry);
  if (
    table.convert(Money.zero(display), display.code).isErr() ||
    table.rateOf(display.code).isErr()
  )
    return { total: null, unconvertible: [] };
  const values: Decimal[] = [];
  const unconvertible: string[] = [];
  for (const b of s.balances) {
    const value = table.convert(b.amount, display.code);
    if (value.isErr()) unconvertible.push(b.accountId);
    else values.push(value.value.amount);
  }
  return { total: Money.of(exactSum(values), display), unconvertible };
}
