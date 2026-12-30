import { isActiveOn } from './active-period.js';
import type { Budget } from './budget.js';
import { addDays, addMonthsToDay, daysBetween, type YearMonth } from './calendar.js';
import { owedPayouts } from './close-reminder.js';
import { earlyPay, journalsForPay, type Journals, type PayEarly } from './early-pay.js';
import { monthlyAmount, occurrencesBetween, type Expense } from './expense.js';
import { paydayChoice } from './income-source.js';
import { Money } from './money.js';
import {
  findOutflows,
  type DatedAccount,
  type OutflowsFound,
  type OutflowsInput,
  type OutflowsUnknown,
} from './outflows-to-date.js';
import { monthPlan, type PlanItemRef } from './plan-read-models.js';
import type { IsoDate } from './rate.js';
import {
  closableMonth,
  upcomingClose,
  type ClosedSnapshot,
  type NextClose,
  type Snapshot,
} from './snapshot.js';
import { isLater } from './moment.js';

/** The days one month's plan is for, both ends included. */
export interface PlanPeriod {
  from: IsoDate;
  to: IsoDate;
  days: number;
}

/**
 * From the day after a close to the same day of the next month, when the next
 * close is due: always one month, because the plan it is set against is for
 * one. A close made earlier or later simply starts the next period then.
 */
export function planPeriod(closedOn: IsoDate): PlanPeriod {
  const to = addMonthsToDay(closedOn, 1);
  return { from: addDays(closedOn, 1), to, days: daysBetween(closedOn, to) };
}

/** Why there is only a plan. */
export type NoFactReason =
  | OutflowsUnknown
  /** No month was closed in the app: a month from the sheet has totals and no balances. */
  | { code: 'no-close' }
  /** The period is over and its month is not closed. */
  | { code: 'late-close' }
  | { code: 'old-balances'; accounts: string[] }
  /**
   * Whether the plan is exceeded depends on charges these Accounts may have been
   * written down before; with none, on one of today, which only a balance of
   * tomorrow can tell.
   */
  | { code: 'mixed-days'; accounts: string[] };

/** The month's plan alone: nothing here says what was spent or what is left. */
export interface PlanWithoutFact {
  kind: 'plan';
  why: NoFactReason;
  /** The month that can be closed today; null when none can. */
  closable: YearMonth | null;
  /** The month that will be, and from which day, while none can. */
  upcoming: NextClose | null;
  /** Planned monthly outgo, as the Plan screen has it. */
  plan: Money;
  /** The Expenses of it, a yearly one by its twelfth. */
  charges: Money;
  /** plan − charges, the Budgets: free by the plan, not in fact. */
  free: Money;
  unconvertible: PlanItemRef[];
}

/** `plan = outflows + ahead + reserve + left`, always. */
export interface PlanWithFact {
  kind: 'fact';
  period: PlanPeriod;
  /** The day the figures are true for: the oldest balance of the Accounts one spends from. */
  asOf: IsoDate;
  closable: YearMonth | null;
  /** What the period costs: its dated charges in full, the rest of the plan by the month. */
  plan: Money;
  /** Planned monthly outgo, as the Plan screen has it. */
  usual: Money;
  /** Yearly payments charged in the period, in full inside `plan`. */
  yearlyDue: Money;
  outflows: Money;
  /** Still to be charged before the period ends. */
  ahead: Money;
  /** The twelfths put aside for yearly payments of other months. */
  reserve: Money;
  /** What the plan leaves to spend; negative when it is exceeded. */
  left: Money;
  /** What the spending Accounts have over the charges before the next pay day; null with no such Account. */
  room: Money | null;
  /** The smaller of `left` and `room`: the one figure that may be called free. */
  free: Money;
  /**
   * The day `free` has to last to, today at the earliest: the end of the
   * period, or the day before the pay day when `room` sets it.
   */
  until: IsoDate;
  /** What would have gone by `expectedOn` at the pace of the plan. */
  expected: Money;
  /**
   * What had gone by then: `outflows` less the known Spends of later days, never
   * below nothing. The pace is `expected` against this and nothing else, in
   * `status` and in words.
   */
  paced: Money;
  /** The day the pace and `status` are for: `asOf`, or the day of the close with older balances. */
  expectedOn: IsoDate;
  status: 'ok' | 'near' | 'over';
  /**
   * Accounts written down before a charge, or on its day, that the balances may
   * lack already: until they are updated it stands both in `outflows` and in `ahead`.
   */
  uneven: string[];
  /** The same of a charge of today and balances of today: no balance written before tomorrow can tell. */
  dueToday: boolean;
  /**
   * Sources whose pay is due today and is not recorded, though a balance written
   * today may hold it: then `free` is too much by as much.
   */
  payToday: string[];
  /** The same of pay due in the next days, or since the last balance, that a balance seems to hold (`earlyPay`). */
  payEarly: PayEarly[];
  /** A pay day is today and its pay is not recorded, whatever the balances: the pace says nothing. */
  payDue: boolean;
  /** Whether the money is there: for all the plan leaves, for the charges only, or not even for them. */
  cash: 'enough' | 'tight' | 'short' | null;
}

export type PlanProgress = { kind: 'no-plan' } | PlanWithoutFact | PlanWithFact;

/** A Spend as far as Free knows it: money that has left an Account and whose reason is known. */
export interface SpendOnAccount {
  accountId: string;
  /** In the currency of the Account, as the server wrote it. */
  accountAmount: Money;
  spentOn: IsoDate;
  /** The moment its amount or way was last written, ISO: when the app learnt of it. */
  knownAt: string;
}

export interface PlanProgressInput extends Omit<OutflowsInput, 'previous'> {
  /** Every closed or imported month, oldest first. */
  snapshots: readonly Snapshot[];
  expenses: readonly Expense[];
  budgets: readonly Budget[];
  /** From how many days on a balance is old: the app's one rule for it. */
  oldAfter: number;
  /**
   * Every Spend learnt of since the close, whatever its day and way; older ones do
   * no harm. A list that has not come is not an empty one: without it a purchase
   * passes for a paid charge, and nothing here can tell (ADR 0040).
   */
  spends?: readonly SpendOnAccount[] | undefined;
  /** The journals of the Accounts `earlyPayAccounts` names; without them no early pay is noticed. */
  journals?: Journals | undefined;
}

const add = (a: Money, b: Money): Money => a.add(b)._unsafeUnwrap();
const less = (a: Money, b: Money): Money => a.subtract(b)._unsafeUnwrap();
const isBelow = (a: Money, b: Money): boolean => a.amount.lt(b.amount);
/** `share` days of the `days` an amount is spread over. */
const spread = (amount: Money, share: number, days: number): Money =>
  Money.of(amount.amount.times(share).div(days), amount.currency);

/** The Accounts one spends from; all of them while none is marked. */
function watched(accounts: readonly DatedAccount[]): DatedAccount[] {
  const active = accounts.filter((a) => !a.archived);
  const spending = active.filter((a) => a.isSpending);
  return spending.length ? spending : active;
}

interface Charge {
  date: IsoDate;
  amount: Money;
}

/** The plan of the period, item by item in the display currency; what has no rate is named. */
function periodPlan(input: PlanProgressInput, period: PlanPeriod) {
  const { table, display, today } = input;
  const unpriced = new Set<string>();
  const worth = (money: Money): Money => {
    const value = table.convert(money, display.code);
    if (value.isOk()) return value.value;
    unpriced.add(money.currency.code);
    return Money.zero(display);
  };
  const zero = Money.zero(display);
  const charges: Charge[] = [];
  let yearlyDue = zero;
  let undated = zero;
  let reserve = zero;
  let budgets = zero;
  for (const e of input.expenses) {
    const dated = occurrencesBetween(e, period.from, period.to).map((o) => ({
      date: o.date,
      amount: worth(o.amount),
    }));
    charges.push(...dated);
    if (e.period === 'yearly') for (const o of dated) yearlyDue = add(yearlyDue, o.amount);
    if (dated.length || !isActiveOn(e, today)) continue;
    if (e.period === 'yearly') reserve = add(reserve, worth(monthlyAmount(e)));
    else if (e.billingDay === null) undated = add(undated, worth(e.amount));
  }
  for (const b of input.budgets)
    if (isActiveOn(b, today)) budgets = add(budgets, worth(b.monthlyLimit));
  const between = (after: IsoDate, to: IsoDate): Money =>
    charges.reduce((sum, o) => (o.date > after && o.date <= to ? add(sum, o.amount) : sum), zero);
  const plan = [undated, reserve, budgets].reduce(
    add,
    between(addDays(period.from, -1), period.to),
  );
  return { charges, plan, yearlyDue, undated, reserve, budgets, between, worth, unpriced };
}

/** The same choice as Home, additionally discounting pay already matched to receipts. */
function payAhead(input: PlanProgressInput, from: IsoDate): IsoDate | null {
  const { inflows, today } = input;
  return (
    paydayChoice(
      input.sources,
      today,
      (source, to) =>
        owedPayouts({ source, inflows, from, to, today }).find((x) => x.payout.date >= today)
          ?.payout.date,
    )?.date ?? null
  );
}

interface KnownSpend {
  accountId: string;
  on: IsoDate;
  /** In the display currency, at today's rates, as what has gone is. */
  amount: Money;
}

/**
 * The Spends the app learnt of after the close, whole: a purchase of before it
 * that was recorded or corrected since may be in what has gone. The moment says
 * so, not the day, which is the question of a Budget (`isInBudgetPeriod`). Null
 * where the close does not say its moment and one of them may be from before it.
 */
function spendsSince(
  { takenOn, takenAt }: ClosedSnapshot,
  spends: readonly SpendOnAccount[],
  worth: (money: Money) => Money,
): KnownSpend[] | null {
  if (!takenAt && spends.some((s) => s.spentOn <= takenOn)) return null;
  return spends
    .filter((s) => !takenAt || isLater(s.knownAt, takenAt))
    .map((s) => ({ accountId: s.accountId, on: s.spentOn, amount: worth(s.accountAmount) }));
}

/**
 * The charges from the day of the oldest balance to the day of the newest, told
 * apart. A balance written on the day of a charge may be from before it. One is
 * `gone` when no Account written down by then had enough for it, and the ones
 * written since lack at least as much: it is in what has gone already. Of any
 * other nobody can say, and it stays ahead. The latest one is looked at first:
 * the fewest Accounts could have paid it.
 *
 * What is known to be spent is no evidence of a charge, so it is taken off what
 * its Account lacks, below nothing too: more spent than lacking is money that
 * came unrecorded, from another of the Accounts perhaps, and what that one lacks
 * is then no charge either.
 */
function chargesBetween(
  input: PlanProgressInput,
  p: ReturnType<typeof periodPlan>,
  found: OutflowsFound,
  span: { spendable: readonly DatedAccount[]; from: IsoDate; newest: IsoDate },
  spends: readonly KnownSpend[],
) {
  const { spendable, from, newest } = span;
  const zero = Money.zero(input.display);
  const sum = (list: readonly Money[]) => list.reduce(add, zero);
  const could = (a: DatedAccount, amount: Money) => {
    if (a.cardType === 'credit' || a.balance.isNegative()) return true;
    const away = input.transfers.filter((t) => t.fromAccountId === a.id).map((t) => t.sent);
    return !isBelow(p.worth([a.balance, ...away].reduce(add)), amount);
  };
  const unexplained = (a: DatedAccount) =>
    less(
      found.lost.get(a.id) ?? zero,
      sum(spends.filter((s) => s.accountId === a.id).map((s) => s.amount)),
    );
  const gone: Charge[] = [];
  let doubt = zero;
  let dueToday = false;
  const behind = new Set<string>();
  const between = p.charges
    .filter((o) => o.date >= from && o.date <= newest)
    .sort((a, b) => b.date.localeCompare(a.date));
  for (const o of between) {
    const [older, sameDay, newer] = [
      spendable.filter((a) => a.updatedOn! < o.date),
      spendable.filter((a) => a.updatedOn! === o.date),
      spendable.filter((a) => a.updatedOn! > o.date),
    ];
    const told = sum([found.bought, ...gone.map((g) => g.amount)]);
    const lack = (list: readonly DatedAccount[]) =>
      !isBelow(less(sum(list.map(unexplained)), told), o.amount);
    const before = [...older, ...sameDay];
    if (!before.some((a) => could(a, o.amount)) && lack(newer)) {
      gone.push(o);
      continue;
    }
    // Written that day at the earliest, and lacking less than it costs: surely ahead.
    if (!older.length && !lack([...sameDay, ...newer])) continue;
    doubt = add(doubt, o.amount);
    const late = before.filter((a) => a.updatedOn! < input.today);
    if (!late.length) dueToday = true;
    for (const a of late) behind.add(a.id);
  }
  return {
    gone,
    doubt,
    dueToday,
    behind: spendable.filter((a) => behind.has(a.id)).map((a) => a.id),
  };
}

/** Every charge from `from` to `until`, also past the end of the period, with the share since `since` of what has no day. */
function chargesUntil(
  input: PlanProgressInput,
  p: ReturnType<typeof periodPlan>,
  span: { from: IsoDate; since: IsoDate; until: IsoDate; days: number },
): Money {
  const { from, since, until, days } = span;
  let sum = spread(p.undated, Math.max(daysBetween(since, until), 0), days);
  for (const e of input.expenses)
    for (const o of occurrencesBetween(e, from, until)) sum = add(sum, p.worth(o.amount));
  return sum;
}

function withoutFact(input: PlanProgressInput, why: NoFactReason): PlanWithoutFact {
  const { expenses, budgets, table, display, today, snapshots } = input;
  const whole = monthPlan({ sources: [], expenses, budgets, table, display, today });
  const charges = monthPlan({ sources: [], expenses, budgets: [], table, display, today });
  return {
    kind: 'plan',
    why,
    closable: closableMonth(snapshots, today),
    upcoming: upcomingClose(snapshots, today),
    plan: whole.plannedOutgo,
    charges: charges.plannedOutgo,
    free: less(whole.plannedOutgo, charges.plannedOutgo),
    unconvertible: whole.unconvertible,
  };
}

/** Whether the pay of today is still to be recorded, for any of the sources. */
const isPayDue = ({ sources, inflows, today }: PlanProgressInput, from: IsoDate): boolean =>
  sources.some((source) =>
    owedPayouts({ source, inflows, from: from < today ? from : today, to: today, today }).some(
      (x) => x.payout.date === today,
    ),
  );

/** Whose journals `planProgress` needs besides, to notice pay that came early. None on an ordinary day. */
export function earlyPayAccounts(input: PlanProgressInput): string[] {
  const previous = input.snapshots.at(-1);
  return previous?.kind === 'closed' ? journalsForPay({ ...input, previous }) : [];
}

/**
 * How the month's plan is doing: what has gone, what is still to be charged and
 * what is free, or the plan alone with the reason why there is no fact.
 *
 * - The figures are true for `asOf`, the day of the oldest balance one spends
 *   from. A charge dated that day or later counts as still ahead, unless the
 *   balances show that it has gone (`chargesBetween`).
 * - A charge counts by its own day, if the Expense was active on it. Budgets and
 *   Expenses with no day count whole while active today, whenever in the period
 *   they were added: the plan is what the person says it is now.
 * - A yearly payment is planned in full in the period it is charged in, and by
 *   its twelfth in any other.
 * - Less gone than was due means a charge has not gone through: it stays ahead.
 *   What is recorded as spent has not paid one: it is taken off first (ADR 0040).
 * - `free` is never more than the spending Accounts have over the charges
 *   before the next pay day. Money that has not come is not counted.
 */
export function planProgress(input: PlanProgressInput): PlanProgress {
  const { snapshots, accounts, display, today } = input;
  const inPlan = [...input.expenses, ...input.budgets].some((x) => isActiveOn(x, today));
  if (!inPlan) return { kind: 'no-plan' };

  const previous = snapshots.at(-1);
  if (previous?.kind !== 'closed') return withoutFact(input, { code: 'no-close' });
  const { takenOn } = previous;
  const period = planPeriod(takenOn);
  if (today > period.to) return withoutFact(input, { code: 'late-close' });

  const spendable = watched(accounts);
  const isOld = (a: DatedAccount) =>
    a.updatedOn === null || daysBetween(a.updatedOn, today) >= input.oldAfter;
  const old = spendable.filter(isOld).map((a) => a.id);
  if (old.length || !spendable.length)
    return withoutFact(input, { code: 'old-balances', accounts: old });

  const found = findOutflows({ ...input, previous });
  if (found.isErr()) return withoutFact(input, found.error);
  const outflows = found.value.total;

  const written = spendable.map((a) => a.updatedOn!).sort();
  const asOf = written[0]!;
  // A balance from before the close is the balance of the close.
  const since = asOf > takenOn ? asOf : takenOn;
  const elapsed = daysBetween(takenOn, since);
  const { days } = period;

  const p = periodPlan(input, period);
  const spends = spendsSince(previous, input.spends ?? [], p.worth);
  if (!spends) return withoutFact(input, { code: 'no-order' });
  const zero = Money.zero(display);
  let onHand: Money | null = null;
  if (spendable[0]!.isSpending) {
    onHand = zero;
    for (const a of spendable) if (!a.balance.isZero()) onHand = add(onHand, p.worth(a.balance));
  }

  const newest = written.at(-1)!;
  /** The first day whose charges the oldest balance may be from before. */
  const from = asOf > takenOn ? asOf : period.from;
  const mixed = chargesBetween(input, p, found.value, { spendable, from, newest }, spends);
  const sumOf = (list: readonly { amount: Money }[]) =>
    list.reduce((sum, o) => add(sum, o.amount), zero);
  const gone = sumOf(mixed.gone);
  const due = add(p.between(takenOn, addDays(from, -1)), gone);
  /** What has gone without `list`, never below nothing. Rounded once, or half a cent of a Spend becomes a whole one. */
  const goneBut = (list: readonly KnownSpend[]) => {
    const rest = less(found.value.exact, sumOf(list)).round();
    return rest.amount.gt(0) ? rest : zero;
  };
  const evidence = goneBut(spends);
  const unpaid = isBelow(evidence, due) ? less(due, evidence) : zero;

  const payday = payAhead(input, period.from);
  const until = payday === null ? period.to : payday > today ? addDays(payday, -1) : today;
  const toCome = less(chargesUntil(input, p, { from, since, until, days }), gone);
  const room = onHand && less(onHand, add(unpaid, toCome));
  if (p.unpriced.size) return withoutFact(input, { code: 'no-rate', currencies: [...p.unpriced] });

  const ahead = [spread(p.undated, days - elapsed, days), unpaid].reduce(
    add,
    less(p.between(addDays(from, -1), period.to), gone),
  );
  const left = [outflows, ahead, p.reserve].reduce(less, p.plan);
  // By the plan a charge is due on its day, whatever the balances say of it.
  const planned = add(p.between(takenOn, since), sumOf(mixed.gone.filter((o) => o.date > since)));
  const expected = add(planned, spread(add(p.undated, p.budgets), elapsed, days));

  const paced = goneBut(spends.filter((s) => s.on > since));

  if (left.isNegative() && !add(left, mixed.doubt).isNegative())
    return withoutFact(input, { code: 'mixed-days', accounts: mixed.behind });

  const byCash = room !== null && isBelow(room, left);
  const free = byCash ? room! : left;
  return {
    kind: 'fact',
    period,
    asOf,
    closable: closableMonth(snapshots, today),
    plan: p.plan,
    usual: withoutFact(input, { code: 'no-close' }).plan,
    yearlyDue: p.yearlyDue,
    outflows,
    ahead,
    reserve: p.reserve,
    left,
    room,
    free,
    until: byCash ? until : period.to,
    expected,
    paced,
    expectedOn: since,
    uneven: mixed.behind,
    dueToday: mixed.dueToday,
    payToday: found.value.payToday,
    payEarly: earlyPay({ ...input, previous }, (after, to) =>
      add(p.between(after, to), spread(add(p.undated, p.budgets), daysBetween(after, to), days)),
    ),
    payDue: isPayDue(input, period.from),
    status: left.isNegative() ? 'over' : isBelow(expected.round(), paced) ? 'near' : 'ok',
    cash: room && (room.isNegative() ? 'short' : byCash ? 'tight' : 'enough'),
  };
}
