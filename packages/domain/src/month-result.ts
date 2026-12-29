import type Decimal from 'decimal.js';
import { compareMonths, type YearMonth } from './calendar.js';
import { DOLLAR, type Currency, type CurrencyRegistry } from './currency.js';
import { exact, exactSum } from './exact.js';
import type { Inflow } from './inflow.js';
import { Money } from './money.js';
import { inflowValue, type RateHistory } from './rate-history.js';
import type { RateTable } from './rate-table.js';
import {
  closeWindow,
  sideOfInflow,
  snapshotCapital,
  snapshotTable,
  type ClosedSnapshot,
  type CloseWindow,
  type Snapshot,
} from './snapshot.js';

/**
 * One closed month, in the display currency (spec §3, "Month result").
 *
 * The lines obey, in exact decimals, whenever no Account is listed as
 * unconvertible:
 *
 * - `saved + revaluation = capital − the previous Snapshot's capital`;
 * - `outflows = inflows − saved`.
 */
export interface MonthResult {
  month: YearMonth;
  kind: 'closed' | 'legacy';
  /** Everything the month's Snapshot holds; null when it cannot be shown in the display currency. */
  capital: Money | null;
  /** The balance changes at the closing rates. Null for the first Snapshot and when `notConvertible`. */
  saved: Money | null;
  /** The old balances repriced from the previous rates to the closing ones. Only between two closed months. */
  revaluation: Money | null;
  /** The window's Inflows at the rates of their own days. Only for a closed month after another Snapshot. */
  inflows: Money | null;
  /** inflows − saved: spending and purchases, one figure for the month. Counts only the Inflows it could price; `unconvertible.inflows` names the rest. */
  outflows: Money | null;
  /** The month's Planned monthly outgo, frozen at the close, at the closing rates. Null when nothing was planned, and when `unconvertible.plan`. */
  plannedOutgo: Money | null;
  /** Saved is a plain capital change with rate moves inside (a legacy month, the cut-over). */
  includesRevaluation: boolean;
  window: CloseWindow | null;
  comment: string | null;
  /** In the previous Snapshot with money, absent now: archived with money left on them. */
  leftAccounts: string[];
  /** What the figures leave out for want of a rate. `plan`: there was a plan, and it cannot be shown; that is not a month without one. */
  unconvertible: { accounts: string[]; inflows: string[]; plan: boolean };
  /** A Snapshot the month rests on cannot be shown in the display currency (a legacy month outside USD/EUR/RUB, or frozen rates without it). */
  notConvertible: boolean;
}

interface MonthInput {
  previous: Snapshot | null;
  current: Snapshot;
  inflows: readonly Inflow[];
  history: RateHistory;
  display: Currency;
  registry: CurrencyRegistry;
}

const ZERO = exact(0);

/** One side of an Account in display: zero when the Account is missing there, null when the table cannot price it. */
function valueOf(table: RateTable, amount: Money | undefined, display: Currency): Decimal | null {
  if (!amount) return ZERO;
  const value = table.convert(amount, display.code);
  return value.isOk() ? value.value.amount : null;
}

/**
 * Saved and Revaluation between two closed months, Account by Account over
 * both Snapshots. Each balance is converted once; Saved is its change at the
 * closing rates, Revaluation the old balance's change of price. An Account
 * that one of the three conversions fails for is listed and left out of both.
 */
function split(previous: ClosedSnapshot, current: ClosedSnapshot, input: MonthInput) {
  const { display, registry } = input;
  const before = snapshotTable(previous, registry);
  const after = snapshotTable(current, registry);
  const was = new Map(previous.balances.map((b) => [b.accountId, b.amount]));
  const now = new Map(current.balances.map((b) => [b.accountId, b.amount]));
  const saved: Decimal[] = [];
  const revaluation: Decimal[] = [];
  const unconvertible: string[] = [];
  for (const id of new Set([...now.keys(), ...was.keys()])) {
    const closing = valueOf(after, now.get(id), display);
    const oldAtClosing = valueOf(after, was.get(id), display);
    const oldAtOpening = valueOf(before, was.get(id), display);
    if (closing === null || oldAtClosing === null || oldAtOpening === null) {
      unconvertible.push(id);
      continue;
    }
    saved.push(exact(closing).minus(oldAtClosing));
    revaluation.push(exact(oldAtClosing).minus(oldAtOpening));
  }
  const leftAccounts = previous.balances
    .filter((b) => !b.amount.isZero() && !now.has(b.accountId))
    .map((b) => b.accountId);
  return {
    saved: exactSum(saved),
    revaluation: exactSum(revaluation),
    unconvertible,
    leftAccounts,
  };
}

/** When a month was closed, without what it froze. */
export type Close = Pick<Snapshot, 'month' | 'kind' | 'takenOn'> & {
  takenAt?: string | null | undefined;
};
type ClosedAt = Pick<ClosedSnapshot, 'month' | 'takenOn' | 'takenAt'>;
type Received = Pick<Inflow, 'receivedOn' | 'accountId' | 'createdAt'>;

const isClosed = (s: Close): s is Close & ClosedAt => s.kind === 'closed';

/**
 * Whether an Inflow came between two closes. By its day, and by the order it
 * was written down in where that says more (`sideOfClose`), so what the plan
 * counts as this period's is this month's when it is closed.
 */
function isWithin(inflow: Received, previous: Close, current: ClosedAt): boolean {
  if (sideOfInflow(current, inflow) === 'after') return false;
  if (isClosed(previous)) return sideOfInflow(previous, inflow) === 'after';
  return inflow.receivedOn >= closeWindow(previous, current.month, current.takenOn).from;
}

/**
 * The closed month whose result counts this Inflow, null when none does: it came
 * since the last close, or before the first. The result is worked out anew from the
 * Inflows every time, so writing one down there changes it.
 */
export function closedMonthOf(closes: readonly Close[], inflow: Received): YearMonth | null {
  const ordered = [...closes].sort((a, b) => compareMonths(a.month, b.month));
  const found = ordered.find((current, i) => {
    const previous = ordered[i - 1];
    return previous && isClosed(current) && isWithin(inflow, previous, current);
  });
  return found?.month ?? null;
}

/** The window's Inflows at their own days' rates, and the frozen plan at the closing rates. */
function flows(previous: Snapshot, current: ClosedSnapshot, input: MonthInput) {
  const { display, history, registry } = input;
  const window = closeWindow(previous, current.month, current.takenOn);
  const received: Decimal[] = [];
  const unconvertible: string[] = [];
  for (const inflow of input.inflows) {
    if (!isWithin(inflow, previous, current)) continue;
    const value = inflowValue(inflow, history, display);
    if (value.isOk()) received.push(value.value.amount);
    else unconvertible.push(inflow.id);
  }
  const usd = current.plannedOutgoUsd;
  const plan =
    usd === null
      ? null
      : snapshotTable(current, registry).convert(Money.of(usd, DOLLAR), display.code);
  return {
    window,
    inflows: exactSum(received),
    unconvertible,
    plannedOutgo: plan?.isOk() ? plan.value : null,
    planUnpriced: plan?.isErr() ?? false,
  };
}

const union = (a: readonly string[], b: readonly string[]) => [...new Set([...a, ...b])];

/**
 * The result of `current` against the Snapshot before it (spec §3 table):
 *
 * - closed → closed: Saved and Revaluation split Account by Account;
 * - legacy on either side: Saved is the plain capital change, no
 *   Revaluation, flagged as including rate moves;
 * - a closed month also counts its window's Inflows, its Outflows and its
 *   frozen plan; a legacy one has none of them;
 * - no previous Snapshot: the starting point, its capital and nothing else.
 */
export function monthResult(input: MonthInput): MonthResult {
  const { previous, current, display, registry } = input;
  const now = snapshotCapital(current, display, registry);
  const result: MonthResult = {
    month: current.month,
    kind: current.kind,
    capital: now.total,
    saved: null,
    revaluation: null,
    inflows: null,
    outflows: null,
    plannedOutgo: null,
    includesRevaluation: false,
    window: null,
    comment: current.comment,
    leftAccounts: [],
    unconvertible: { accounts: now.unconvertible, inflows: [], plan: false },
    notConvertible: now.total === null,
  };
  if (!previous) return result;

  const before = snapshotCapital(previous, display, registry);
  result.notConvertible = now.total === null || before.total === null;
  result.unconvertible.accounts = union(now.unconvertible, before.unconvertible);
  let saved: Decimal | null = null;
  let revaluation: Decimal | null = null;
  if (previous.kind === 'closed' && current.kind === 'closed') {
    const parts = split(previous, current, input);
    result.leftAccounts = parts.leftAccounts;
    if (!result.notConvertible) {
      saved = parts.saved;
      revaluation = parts.revaluation;
      result.unconvertible.accounts = parts.unconvertible;
    }
  } else if (now.total && before.total) {
    saved = exact(now.total.amount).minus(before.total.amount);
  }

  if (current.kind === 'closed') {
    const f = flows(previous, current, input);
    result.window = f.window;
    result.inflows = Money.of(f.inflows, display);
    result.plannedOutgo = f.plannedOutgo;
    result.unconvertible.inflows = f.unconvertible;
    result.unconvertible.plan = f.planUnpriced;
    if (saved) result.outflows = Money.of(f.inflows.minus(saved), display);
  }
  result.saved = saved && Money.of(saved, display);
  result.revaluation = revaluation && Money.of(revaluation, display);
  result.includesRevaluation = revaluation === null && saved !== null;
  return result;
}

/** Every Snapshot's result against the one before it, oldest month first. */
export function monthResults(input: {
  snapshots: readonly Snapshot[];
  inflows: readonly Inflow[];
  history: RateHistory;
  display: Currency;
  registry: CurrencyRegistry;
}): MonthResult[] {
  const { snapshots, ...rest } = input;
  const ordered = [...snapshots].sort((a, b) => compareMonths(a.month, b.month));
  return ordered.map((current, i) =>
    monthResult({ ...rest, previous: ordered[i - 1] ?? null, current }),
  );
}
