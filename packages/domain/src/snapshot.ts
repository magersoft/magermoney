import type Decimal from 'decimal.js';
import { err, ok, type Result } from 'neverthrow';
import type { Account } from './account.js';
import { isActiveOn } from './active-period.js';
import type { Budget } from './budget.js';
import { RateMissingError } from './errors.js';
import type { Expense } from './expense.js';
import { monthPlan } from './plan-read-models.js';
import {
  addDays,
  addMonths,
  compareMonths,
  firstDayOf,
  lastDayOf,
  monthOf,
  type YearMonth,
} from './calendar.js';
import { DOLLAR, type Currency, type CurrencyRegistry } from './currency.js';
import { exactSum } from './exact.js';
import type { Inflow } from './inflow.js';
import { Money } from './money.js';
import type { IsoDate, Rate } from './rate.js';
import { RateTable } from './rate-table.js';
import { isLater } from './moment.js';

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
  /** The moment the balances were frozen, ISO; absent from an answer that does not say it. */
  takenAt?: string | null | undefined;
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

/** The month whose turn it is to be closed, and the day from which it can be. */
export interface NextClose {
  month: YearMonth;
  /** The first day after the month: until then it is still running. */
  from: IsoDate;
}

/**
 * The next month in line: the one after the latest Snapshot, or last month
 * when nothing has been closed yet. Closing late leaves the earliest unclosed
 * month first: months are closed one at a time, in order.
 */
export function nextClose(
  snapshots: readonly Pick<Snapshot, 'month'>[],
  today: IsoDate,
): NextClose {
  let latest: YearMonth | null = null;
  for (const s of snapshots) if (!latest || compareMonths(s.month, latest) > 0) latest = s.month;
  const month = latest ? addMonths(latest, 1) : addMonths(monthOf(today), -1);
  return { month, from: firstDayOf(addMonths(month, 1)) };
}

/**
 * The month that can be closed now: the next in line, once it is over. Null
 * while it is still running, so it is never the current month, a future one,
 * or one that already has a Snapshot.
 */
export function closableMonth(
  snapshots: readonly Pick<Snapshot, 'month'>[],
  today: IsoDate,
): YearMonth | null {
  const { month, from } = nextClose(snapshots, today);
  return from <= today ? month : null;
}

/** What there is to say while nothing can be closed: which month will be, and from which day. Null once one can. */
export function upcomingClose(
  snapshots: readonly Pick<Snapshot, 'month'>[],
  today: IsoDate,
): NextClose | null {
  const next = nextClose(snapshots, today);
  return next.from > today ? next : null;
}

/**
 * The Snapshot that can be retaken on `today`, from all of them oldest first:
 * the latest, when it is a closed one taken in today's calendar month
 * (ADR 0019: retake, not reopen). Null for a month from the sheet, and once
 * the month of the close is over: the figures a retake would freeze then
 * belong to the month after it.
 */
export function retakeableSnapshot<S extends Pick<Snapshot, 'kind' | 'takenOn'>>(
  ordered: readonly S[],
  today: IsoDate,
): S | null {
  const latest = ordered.at(-1);
  if (!latest || latest.kind !== 'closed' || latest.takenOn === null) return null;
  return compareMonths(monthOf(latest.takenOn), monthOf(today)) === 0 ? latest : null;
}

/**
 * The span whose Inflows belong to `month` when it is closed on `takenOn`:
 * from the day after the previous Snapshot was taken, or from the first of the
 * month when the previous one has no day (an older legacy row) or there is
 * none, up to `takenOn`. Consecutive closes leave no gap and no overlap; two
 * closes on one day leave the second window empty.
 */
export function closeWindow(
  previous: Pick<Snapshot, 'takenOn'> | null,
  month: YearMonth,
  takenOn: IsoDate,
): CloseWindow {
  const from = previous?.takenOn ? addDays(previous.takenOn, 1) : firstDayOf(month);
  return { from, to: takenOn };
}

/** A record as the close knows it. */
export interface RecordedMove {
  /** The day it is dated. */
  on: IsoDate;
  /** The moment it was written down, ISO; absent from an answer that does not say it. */
  createdAt?: string | null | undefined;
  /** Writing it down moved a balance by itself: a Transfer, or an Inflow credited to an Account. */
  movesBalance: boolean;
}

/**
 * Whether a record was in the balances a close froze or came after them.
 *
 * What moves a balance by itself did so the moment it was written down, so the
 * two moments decide whatever day it is dated. Any other record is only as good
 * as its date, and the moments decide for the one dated the day of the close.
 * Without them that one is `unknown`.
 */
export function sideOfClose(
  close: Pick<ClosedSnapshot, 'takenOn' | 'takenAt'>,
  record: RecordedMove,
): 'before' | 'after' | 'unknown' {
  const order =
    close.takenAt && record.createdAt
      ? isLater(record.createdAt, close.takenAt)
        ? 'after'
        : 'before'
      : null;
  if (order && (record.movesBalance || record.on === close.takenOn)) return order;
  if (record.on === close.takenOn) return 'unknown';
  return record.on > close.takenOn ? 'after' : 'before';
}

export const sideOfInflow = (
  close: Pick<ClosedSnapshot, 'takenOn' | 'takenAt'>,
  f: Pick<Inflow, 'receivedOn' | 'accountId' | 'createdAt'>,
) =>
  sideOfClose(close, {
    on: f.receivedOn,
    createdAt: f.createdAt,
    movesBalance: f.accountId !== null,
  });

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

/**
 * The month's Planned monthly outgo in dollars, to be frozen when it is
 * closed: the Expenses and Budget limits as the plan read on the month's last
 * day (`monthPlan` with `today` set to it), converted at `table`, the rates of
 * the day of the close. Something that ended earlier in the month is no longer
 * part of its plan, and something that starts next month is not yet.
 *
 * Null when nothing was planned. A plan that cannot be priced in full is an
 * error naming the first currency without a rate: the figure is frozen for
 * good, so a part of it left out would never come back.
 */
export function monthPlannedOutgoUsd(input: {
  expenses: readonly Expense[];
  budgets: readonly Budget[];
  month: YearMonth;
  table: RateTable;
}): Result<Decimal | null, RateMissingError> {
  const { expenses, budgets, table } = input;
  const today = lastDayOf(input.month);
  const planned =
    expenses.some((e) => isActiveOn(e, today)) || budgets.some((b) => isActiveOn(b, today));
  if (!planned) return ok(null);
  const plan = monthPlan({ sources: [], expenses, budgets, table, display: DOLLAR, today });
  const missing = plan.unconvertible[0];
  if (!missing) return ok(plan.plannedOutgo.amount);
  // The ref names one of the items passed in, so it is always found.
  const unpriced =
    missing.kind === 'budget'
      ? budgets.find((b) => b.id === missing.id)!.monthlyLimit
      : expenses.find((e) => e.id === missing.id)!.amount;
  return err(new RateMissingError(unpriced.currency.code, DOLLAR.code, table.date));
}

/**
 * The Snapshot a close made today would freeze, so the screen can show it
 * before anything is stored and the server stores exactly the same: every
 * Account that is not archived with its balance, and the given rates dated
 * today, whichever day each was published (`rates` are the ones in force
 * today, `pickRatesOn`).
 */
export function previewSnapshot(input: {
  month: YearMonth;
  today: IsoDate;
  accounts: readonly Account[];
  rates: readonly Rate[];
  plannedOutgoUsd: Decimal | null;
  comment: string | null;
}): ClosedSnapshot {
  return {
    id: 'preview',
    month: input.month,
    kind: 'closed',
    takenOn: input.today,
    balances: input.accounts
      .filter((a) => !a.archived)
      .map((a) => ({ accountId: a.id, amount: a.balance })),
    rates: input.rates.map((r) => ({ ...r, date: input.today })),
    plannedOutgoUsd: input.plannedOutgoUsd,
    comment: input.comment,
  };
}
