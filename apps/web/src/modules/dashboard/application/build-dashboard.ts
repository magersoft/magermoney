import {
  addDays,
  assetsTotal,
  daysToPayday,
  firstOfMonth,
  inflowsVsPlan,
  isActiveOn,
  monthPlan,
  nextPayday,
  parseIso,
  perDay,
  upcomingEvents,
  type Asset,
  type Budget,
  type CurrencyRegistry,
  type Expense,
  type IncomeSource,
  type Inflow,
  type InflowsVsPlan,
  type IsoDate,
  type Money,
  type MonthPlan,
  type PlanItemRef,
  type RateHistory,
  type RateTable,
  type UpcomingEvent,
  type YearMonth,
} from '@magermoney/domain';
import type { CapitalSummary } from '@/modules/accounts';
import type { MonthSaving } from '@/modules/snapshots';
import { debtsOf } from './debts';

export const UPCOMING_DAYS = 30;

export interface DashboardInput {
  capital: CapitalSummary | undefined;
  /** Owned things. Only the ones marked for it join the capital. */
  assets: readonly Asset[];
  sources: readonly IncomeSource[];
  expenses: readonly Expense[];
  budgets: readonly Budget[];
  /**
   * Inflows of the current month and the one before it: the tiles are the
   * difference between the two, so the screen fetches both in one window.
   */
  inflows: readonly Inflow[];
  /** Today's rates: the plan, the capital and what was expected convert at these. */
  table: RateTable | undefined;
  /**
   * The rates of the same two months, day by day: what actually arrived
   * converts at its own day's rate. Missing while it loads; a history that
   * will not come is an empty one, and every receipt it cannot price is
   * named rather than counted as zero.
   */
  history: RateHistory | undefined;
  registry: CurrencyRegistry;
  display: string;
  today: IsoDate;
  /** Every closed or imported month's Saved, oldest first. Absent: no month is closed. */
  savings?: readonly MonthSaving[];
}
export interface UpcomingDay {
  date: IsoDate;
  events: UpcomingEvent[];
}
/**
 * One tile: a month's figure and the same figure a month earlier. The two are
 * shown as amounts and never as a percentage: half a month against a whole one
 * read as a fall of half, and a smaller saving as a loss.
 */
export interface MonthStat {
  /** This month, in the display currency. */
  amount: Money;
  /** The month before, in the display currency; null when it held nothing. */
  previous: Money | null;
}
/** What the latest month with a Saved put aside, or only changed by, beside the month before it. */
export interface SavedStat {
  month: YearMonth;
  amount: Money;
  /** The rate moves are inside the amount: then it is the month's change, and nothing calls it saved. */
  withRates: boolean;
  /**
   * The month before's Saved; null when it has none (the first month, or one the
   * currency cannot show), when either month leaves accounts out, and when only
   * one of them has the rate moves inside: unlike amounts are not set side by side.
   */
  previous: { month: YearMonth; amount: Money } | null;
  /** The amount leaves out accounts with no frozen rate; the screen says so. */
  incomplete: boolean;
}

export interface DashboardModel {
  /**
   * The accounts *and* the assets marked for the capital: what the person owns,
   * which is the question the headline number answers. `unconvertible` stays
   * the accounts' own — the assets report theirs beside it, because an Asset is
   * not an Account and the screen names them differently.
   */
  capital: CapitalSummary;
  assets: { total: Money; unconvertible: Asset[] };
  /** Currencies in which more is owed than held; the total has them subtracted. */
  owed: Money[];
  payday: { date: IsoDate | null; days: number | null; perDay: Money | null };
  plan: MonthPlan;
  /**
   * The two tiles. Income is what actually arrived. The second is what the
   * latest closed month put aside (`saved`), and the month's planned outgo
   * (`outgo`) only while no month has a Saved: the plan is on the ring above
   * as well, and what was put aside is the fact the person closed a month for.
   */
  stats: { income: MonthStat; outgo: MonthStat; saved: SavedStat | null };
  inflows: InflowsVsPlan;
  /**
   * What the income tile could not price, named under it: this month's
   * sources and receipts (`inflows.unconvertible`), then last month's
   * receipts, which the tile's change is measured against.
   */
  incomeUnconvertible: PlanItemRef[];
  upcoming: UpcomingDay[];
  /** Active expenses the Upcoming list cannot place: no billing day, or yearly without a month. */
  undatedExpenses: number;
  has: { sources: boolean; outgo: boolean };
}

const isUndated = (e: Expense) =>
  e.billingDay === null || (e.period === 'yearly' && e.billingMonth === null);

const stat = (amount: Money, previous: Money): MonthStat => ({
  amount,
  previous: previous.isZero() ? null : previous,
});

/** The latest month with a Saved, beside the one right before it. Null while no month has one. */
function savedStat(savings: readonly MonthSaving[]): SavedStat | null {
  const at = savings.findLastIndex((m) => m.saved !== null);
  const latest = savings[at];
  if (!latest?.saved) return null;
  const before = savings[at - 1];
  return {
    month: latest.month,
    amount: latest.saved,
    withRates: latest.withRates,
    previous:
      before?.saved &&
      before.withRates === latest.withRates &&
      !before.incomplete &&
      !latest.incomplete
        ? { month: before.month, amount: before.saved }
        : null,
    incomplete: latest.incomplete,
  };
}

/** Pure: the whole home screen. Undefined while capital, rates, their history or the display currency are missing. */
export function buildDashboard(input: DashboardInput): DashboardModel | undefined {
  const { capital, assets, sources, expenses, budgets, inflows, table, history, registry, today } =
    input;
  const display = registry.get(input.display);
  if (!capital || !table || !history || display.isErr()) return undefined;

  const days = daysToPayday(sources, today);
  const byDate = new Map<IsoDate, UpcomingEvent[]>();
  for (const e of upcomingEvents({ sources, expenses, today, days: UPCOMING_DAYS }))
    byDate.set(e.date, [...(byDate.get(e.date) ?? []), e]);

  const activeExpenses = expenses.filter((e) => isActiveOn(e, today));
  /* The day before this month began: the month before, read the same way today is. */
  const lastMonthEnd = addDays(firstOfMonth(today), -1);
  const plan = monthPlan({ sources, expenses, budgets, table, display: display.value, today });
  const lastPlan = monthPlan({
    sources,
    expenses,
    budgets,
    table,
    display: display.value,
    today: lastMonthEnd,
  });
  const received = (of: IsoDate) => {
    const m = parseIso(of);
    return inflowsVsPlan({
      sources,
      inflows,
      month: { year: m.year, month: m.month },
      table,
      history,
      display: display.value,
    });
  };
  const thisMonth = received(today);
  const lastMonth = received(lastMonthEnd);
  /* An Inflow falls in one month only, so last month's receipts never repeat this month's. */
  const incomeUnconvertible = [
    ...thisMonth.unconvertible,
    ...lastMonth.unconvertible.filter((r) => r.kind === 'inflow'),
  ];
  /* Accounts plus the owned things: one number for everything owned. */
  const owned = assetsTotal(assets, table, display.value);
  const withAssets: CapitalSummary = {
    ...capital,
    total: capital.total.add(owned.total)._unsafeUnwrap(),
  };
  return {
    capital: withAssets,
    assets: owned,
    owed: debtsOf(capital.groups.flatMap((g) => g.accounts)),
    payday: {
      date: nextPayday(sources, today),
      days,
      perDay:
        days === null || !capital.availableUntilPayday
          ? null
          : perDay(capital.availableUntilPayday, days),
    },
    plan,
    stats: {
      income: stat(thisMonth.totalReceived, lastMonth.totalReceived),
      outgo: stat(plan.plannedOutgo, lastPlan.plannedOutgo),
      saved: savedStat(input.savings ?? []),
    },
    inflows: thisMonth,
    incomeUnconvertible,
    upcoming: [...byDate.entries()].map(([date, events]) => ({ date, events })),
    undatedExpenses: activeExpenses.filter(isUndated).length,
    has: {
      /* One that starts next month is an income too: Home does not ask for the first. */
      sources: plan.incomeFrom !== null || sources.some((s) => isActiveOn(s, today)),
      outgo: activeExpenses.length > 0 || budgets.some((b) => isActiveOn(b, today)),
    },
  };
}
