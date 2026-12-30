import {
  Decimal,
  addDays,
  assetsTotal,
  daysBetween,
  earlyPayAccounts,
  isActiveOn,
  mondayOf,
  paydayChoice,
  occurrencesBetween,
  payoutsBetween,
  planPeriod,
  planProgress,
  upcomingClose,
  upcomingEvents,
  PAYDAY_LOOKAHEAD_DAYS,
  type Account,
  type Asset,
  type Budget,
  type Currency,
  type CurrencyRegistry,
  type DatedAccount,
  type Expense,
  type IncomeSource,
  type Inflow,
  type IsoDate,
  type Journals,
  type Money,
  type OwnTransfer,
  type PlanPeriod,
  type RateTable,
  type Snapshot,
  type SpendOnAccount,
  type UpcomingEvent,
} from '@magermoney/domain';
import type { CapitalSummary } from '@/modules/accounts';
import type { CapitalMonth, MonthSaving } from '@/modules/snapshots';
import { debtsOf } from './debts';
import { toldByAmounts, type VesselProgress } from './vessel';

export const CALENDAR_WEEKS = 5;
/** As many months as are told apart at a glance. */
export const SAVED_MONTHS = 6;

export interface DashboardInput {
  capital: CapitalSummary | undefined;
  /** Every account with the day its balance was written down, archived ones too. */
  accounts: readonly DatedAccount[];
  /** Owned things. Only the ones marked for it join the capital. */
  assets: readonly Asset[];
  sources: readonly IncomeSource[];
  expenses: readonly Expense[];
  budgets: readonly Budget[];
  /** Every Inflow since `PAY_LOOKBACK_DAYS` before the close (`planProgress`). */
  inflows: readonly Inflow[];
  /** Null when the list never came: then nobody can say what has gone. */
  transfers: readonly OwnTransfer[] | null;
  /** Null for the same reason. */
  snapshots: readonly Snapshot[] | null;
  /**
   * Every Spend learnt of since the close; null when the list never came whole.
   * Without them a purchase would pass for a charge that has gone.
   */
  spends: readonly SpendOnAccount[] | null;
  /** The journals of the accounts `payJournals` names; absent until every one of them has come. */
  journals?: Journals | undefined;
  /** Today's rates. */
  table: RateTable | undefined;
  registry: CurrencyRegistry;
  display: string;
  today: IsoDate;
  /** From how many days on a balance is old: the app's one rule for it. */
  oldAfter: number;
  /** Every closed or imported month's Saved, oldest first. */
  savings?: readonly MonthSaving[];
  /** The money on the accounts by month, up to now; the last one is now. */
  months?: readonly CapitalMonth[];
}

/** One day of the calendar. The days of this week that are over have no events. */
export interface CalendarDay {
  date: IsoDate;
  past: boolean;
  events: UpcomingEvent[];
}

/** The primary schedule or the nearest available personal payout. */
export interface Payday {
  sourceId: string;
  date: IsoDate;
  days: number;
  name: string;
  /** In the source's own currency. */
  amount: Money;
  /** How much of the wait since the payout before it is over, 0 to 1. */
  waited: number;
}

/** Money of one currency on the active accounts. */
export interface CurrencyPart {
  code: string;
  /** In the display currency; null without a rate. */
  value: Money | null;
  /** Of everything held, 0 to 1; null for a debt and for what has no rate. Drawing and per cent only. */
  share: number | null;
  /** In the order the accounts screen has them, never by amount: the order is seen while amounts are hidden. */
  accounts: Account[];
}

/** How the money on the accounts changed since the latest close, and by what. */
export type SinceClose = Pick<CapitalMonth, 'change' | 'parts' | 'against'>;

export interface DashboardModel {
  /**
   * The accounts *and* the assets marked for the capital: what the person owns,
   * which is the question the headline number answers. `unconvertible` stays
   * the accounts' own — the assets report theirs beside it, because an Asset is
   * not an Account and the screen names them differently.
   */
  capital: CapitalSummary;
  assets: { total: Money; unconvertible: Asset[] };
  /** What of the total is money on the accounts. */
  onAccounts: Money;
  /** Currencies in which more is owed than held; the total has them subtracted. */
  owed: Money[];
  since: SinceClose | null;
  progress: VesselProgress;
  /** The journals that tell whether pay came early are not there, or are older than the balances. */
  payUnseen: boolean;
  /** The month since the latest close; null while none was closed in the app. */
  period: PlanPeriod | null;
  /** A yearly payment falls in that month, in full inside its plan. */
  yearlyDue: boolean;
  /** Where to look at the recorded Inflow that may be the money the reason is about: its source. */
  inflowSource: string | null;
  /** The day of the oldest balance among the accounts one spends from; null when one was never written. */
  asOf: IsoDate | null;
  spending: {
    count: number;
    chargesBeforePay: boolean;
    currency: Currency;
    total: Money | null;
    missingRate: boolean;
    asOf: IsoDate | null;
    stale: boolean;
    oldestId: string | null;
  };
  payday: Payday | null;
  calendar: CalendarDay[];
  /** Active expenses no day of the calendar can have: no billing day, or yearly without a month. */
  undatedExpenses: number;
  /** The latest months with a Saved, oldest first. */
  saved: (MonthSaving & { saved: Money })[];
  /** The largest first, what has no rate last. */
  currencies: CurrencyPart[];
  has: { accounts: boolean; months: boolean; outgo: boolean };
}

const isUndated = (e: Expense) =>
  e.billingDay === null || (e.period === 'yearly' && e.billingMonth === null);

function paydayOf(sources: readonly IncomeSource[], today: IsoDate): Payday | null {
  const choice = paydayChoice(sources, today);
  if (!choice) return null;
  const { source, date } = choice;
  const days = daysBetween(today, date);
  const amount = payoutsBetween(source, date, date)
    .map((p) => p.amount)
    .reduce((sum, part) => sum.add(part)._unsafeUnwrap());
  const before = payoutsBetween(source, addDays(today, -PAYDAY_LOOKAHEAD_DAYS), addDays(date, -1));
  const wait = before.length ? daysBetween(before.at(-1)!.date, date) : 30;
  return {
    sourceId: source.id,
    date,
    days,
    name: source.name,
    amount,
    waited: Math.max(0, 1 - days / wait),
  };
}

function calendarOf(input: DashboardInput): CalendarDay[] {
  const { sources, expenses, today } = input;
  const from = mondayOf(today);
  const length = CALENDAR_WEEKS * 7;
  const events = upcomingEvents({
    sources,
    expenses,
    today,
    days: length - daysBetween(from, today),
  });
  return Array.from({ length }, (_, i) => {
    const date = addDays(from, i);
    return { date, past: date < today, events: events.filter((e) => e.date === date) };
  });
}

/** The same denominator for individual tiles and the currencies folded together. */
export function positiveCurrencyTotal(parts: readonly Pick<CurrencyPart, 'value'>[]) {
  return parts.reduce(
    (sum, { value }) => (value?.amount.gt(0) ? sum.plus(value.amount) : sum),
    new Decimal(0),
  );
}

function currenciesOf(
  groups: CapitalSummary['groups'],
  table: RateTable,
  display: string,
): CurrencyPart[] {
  const held = new Map<string, Account[]>();
  for (const account of groups.flatMap((g) => g.accounts)) {
    const { code } = account.balance.currency;
    held.set(code, [...(held.get(code) ?? []), account]);
  }
  const parts = [...held].map(([code, accounts]) => ({
    code,
    accounts,
    value: table
      .convert(
        accounts.map((a) => a.balance).reduce((sum, b) => sum.add(b)._unsafeUnwrap()),
        display,
      )
      .unwrapOr(null),
  }));
  const whole = positiveCurrencyTotal(parts);
  return parts
    .map((p) => ({
      ...p,
      share:
        !p.value || p.value.isNegative()
          ? null
          : whole.isZero()
            ? 0
            : p.value.amount.div(whole).toNumber(),
    }))
    .sort(
      (a, b) =>
        Number(a.value === null) - Number(b.value === null) ||
        (a.value && b.value ? b.value.amount.comparedTo(a.value.amount) : 0) ||
        a.code.localeCompare(b.code),
    );
}

/** Without the months, the transfers or the Spends there is the plan and nothing to set against it. */
function progressOf(
  input: DashboardInput,
  plan: Omit<Parameters<typeof planProgress>[0], 'snapshots' | 'transfers'>,
): VesselProgress {
  const { snapshots, transfers, spends } = input;
  if (snapshots && transfers) {
    const progress = planProgress({ ...plan, snapshots, transfers, spends: spends ?? [] });
    /* Without the Spends a fact would be a guess, and so would a reason the amounts tell. */
    if (
      spends ||
      (progress.kind === 'plan' ? !toldByAmounts(progress.why) : progress.kind !== 'fact')
    )
      return progress;
  }
  const alone = planProgress({ ...plan, snapshots: [], transfers: [] });
  return alone.kind === 'plan'
    ? {
        ...alone,
        why: { code: snapshots && transfers ? 'spends-not-loaded' : 'not-loaded' },
        closable: null,
        upcoming: snapshots && upcomingClose(snapshots, plan.today),
      }
    : alone;
}

const planInput = (input: DashboardInput, table: RateTable, display: Currency) => ({
  accounts: input.accounts,
  assets: input.assets,
  sources: input.sources,
  expenses: input.expenses,
  budgets: input.budgets,
  inflows: input.inflows,
  journals: input.journals,
  table,
  display,
  today: input.today,
  oldAfter: input.oldAfter,
});

/** Whose journals tell whether a pay came before its pay day: nobody's on an ordinary day. */
export function payJournals(input: DashboardInput): string[] {
  const { snapshots, transfers, table } = input;
  const display = input.registry.get(input.display).unwrapOr(null);
  return snapshots && transfers && table && display
    ? earlyPayAccounts({ ...planInput(input, table, display), snapshots, transfers })
    : [];
}

/** An account that was written down since its journal was read, without a connection say, is in no journal yet. */
const isUnseen = ({ accounts, journals }: DashboardInput, id: string): boolean => {
  const { balance, updatedAt } = accounts.find((a) => a.id === id)!;
  const last = journals?.get(id)?.at(-1);
  return !last || !last.amount.amount.eq(balance.amount) || (!!updatedAt && last.at < updatedAt);
};

/** Pure: the whole home screen. Undefined while capital, rates or the display currency are missing. */
export function buildDashboard(input: DashboardInput): DashboardModel | undefined {
  const { capital, accounts, assets, sources, expenses, budgets, inflows, table, today } = input;
  const display = input.registry.get(input.display).unwrapOr(null);
  if (!capital || !table || !display) return undefined;

  const { snapshots, months = [] } = input;
  const closed = snapshots?.at(-1);
  const active = accounts.filter((a) => !a.archived);
  const spending = active.filter((a) => a.isSpending);
  const written = (spending.length ? spending : active).map((a) => a.updatedOn);
  const asOf = written.includes(null) ? null : (written.sort()[0] ?? null);
  const oldest = spending.find((a) => a.updatedOn === asOf);
  const now = months.at(-1);
  const payday = paydayOf(sources, today);
  const activeExpenses = expenses.filter((e) => isActiveOn(e, today));

  const period = closed?.kind === 'closed' ? planPeriod(closed.takenOn) : null;

  const progress = progressOf(input, planInput(input, table, display));
  const why = progress.kind === 'plan' ? progress.why : null;
  const recorded = why && 'inflows' in why ? why.inflows[0] : undefined;

  /* Accounts plus the owned things: one number for everything owned. */
  const owned = assetsTotal(assets, table, display);
  return {
    capital: { ...capital, total: capital.total.add(owned.total)._unsafeUnwrap() },
    assets: owned,
    onAccounts: capital.total,
    owed: debtsOf(capital.groups.flatMap((g) => g.accounts)),
    since: now?.against ? now : null,
    progress,
    payUnseen: payJournals(input).some((id) => isUnseen(input, id)),
    inflowSource: inflows.find((f) => f.id === recorded)?.incomeSourceId ?? null,
    period,
    yearlyDue:
      period !== null &&
      expenses.some(
        (e) => e.period === 'yearly' && occurrencesBetween(e, period.from, period.to).length > 0,
      ),
    asOf,
    spending: {
      count: spending.length,
      // A chosen pay day can be beyond the five weeks drawn in the calendar.
      chargesBeforePay:
        !!payday?.days &&
        expenses.some((e) => occurrencesBetween(e, today, addDays(payday.date, -1)).length > 0),
      currency: display,
      total: capital.availableUntilPayday,
      missingRate: capital.unconvertible.some((a) => a.isSpending),
      asOf: oldest ? asOf : null,
      stale: asOf === null || daysBetween(asOf, today) >= input.oldAfter,
      oldestId: oldest?.id ?? null,
    },
    payday,
    calendar: calendarOf(input),
    undatedExpenses: activeExpenses.filter(isUndated).length,
    saved: (input.savings ?? [])
      .filter((m): m is MonthSaving & { saved: Money } => m.saved !== null)
      .slice(-SAVED_MONTHS),
    currencies: currenciesOf(capital.groups, table, display.code),
    has: {
      accounts: active.length > 0,
      months: (snapshots?.length ?? 0) > 0,
      outgo: activeExpenses.length > 0 || budgets.some((b) => isActiveOn(b, today)),
    },
  };
}
