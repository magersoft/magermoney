import {
  Money,
  daysBetween,
  type IsoDate,
  type NoFactReason,
  type PayEarly,
  type PlanPeriod,
  type PlanProgress,
  type PlanWithFact,
  type PlanWithoutFact,
} from '@magermoney/domain';

/** A list the fact is worked out from never came: nothing is wrong with what the person wrote. */
export type VesselReason = NoFactReason | { code: 'not-loaded' };
export type VesselPlan = Omit<PlanWithoutFact, 'why'> & { why: VesselReason };
export type VesselProgress = Exclude<PlanProgress, PlanWithoutFact> | VesselPlan;

/**
 * How the plan is doing, in one word. `tight` and `short` are about the money
 * on the accounts: it is not enough for all the plan leaves, or not even for
 * the charges.
 */
export type VesselState = 'ok' | 'near' | 'over' | 'tight' | 'short' | 'plan' | 'hidden';

export interface VesselLabel {
  id: 'plan' | 'gone' | 'today' | 'free' | 'left' | 'charges';
  /** Where on the glass it points, 0 is the bottom and 1 the rim. */
  at: number;
  amount: Money | null;
}

export type Pace =
  | { kind: 'less' | 'more'; amount: Money }
  | { kind: 'even' | 'hidden' }
  /** The plan leaves more than there is to spend it from. */
  | { kind: 'cash' };

/** Everything the vessel shows. The text, the drawing and the scene are made of this and nothing else. */
export interface VesselView {
  kind: 'fact' | 'plan';
  state: VesselState;
  /** What the large figure is: free, short of the plan, short of the charges, or free by the plan alone. */
  headline: 'free' | 'missing' | 'unpaid' | 'planned';
  /** Never negative: the headline says which way. */
  amount: Money;
  until: IsoDate | null;
  /** `until` is today: a day that is going on is named by that word. */
  untilToday: boolean;
  /** What of it a day until `until`; null when nothing is free, for today alone, and while the pay may be missing. */
  perDay: Money | null;
  /** Sources paid today with nothing recorded, though the balances may hold it: «free» may be too much. */
  payToday: string[];
  /**
   * Whether what has gone may be too little by a whole pay: one may be `missing`
   * from the records, or it is `unseen` whether one is. Until it is `known` that
   * none is, nothing is on plan, there is no amount a day, and «less» is not
   * said. What is only unseen keeps its place, for the answer is on its way.
   */
  pay: 'known' | 'missing' | 'unseen';
  /** Pay a balance seems to hold before its day, with nothing recorded: the same is wrong with «free». */
  payEarly: PayEarly[];
  /** A charge of today that nobody can say has gone: it is among the ones ahead. */
  dueToday: boolean;
  /**
   * Shares of the glass. Floats from here on, for drawing only (ADR 0001). The
   * liquid is the headline over the charges, so the picture and the figure
   * never tell two things.
   */
  level: number;
  charges: number;
  today: number | null;
  /** The day `today` and the pace are for, where the balances are from before today; null when it is today. */
  paceOn: IsoDate | null;
  /** The charges ahead stand higher than what is left: the gap is hatched. */
  gap: boolean;
  labels: VesselLabel[];
  period: (PlanPeriod & { passed: number }) | null;
  pace: Pace | null;
  /** Yearly payments that fall in the period, inside the plan in full. */
  yearly: Money | null;
  /** What the Plan screen says the month costs, where the plan here is another one and not only by them. */
  usual: Money | null;
  /** Accounts whose balance is from before a charge the others may lack already: a charge counted twice until they are updated. */
  uneven: string[];
}

const positive = (m: Money): Money => (m.isNegative() ? m.multiply(-1) : m);
const share = (part: Money, whole: Money): number =>
  whole.isZero() ? 0 : Math.min(1, Math.max(0, part.amount.div(whole.amount).toNumber()));

/** Why there is no fact, where the answer itself depends on an amount: hidden, it is not told apart. */
const TOLD_BY_AMOUNTS = new Set<VesselReason['code']>([
  'archived-money',
  'mixed-days',
  'more-money',
]);
const toldByAmounts = (why: VesselReason) =>
  TOLD_BY_AMOUNTS.has(why.code) ||
  /* A recorded Inflow is not taken for the pay because it is smaller. */
  (why.code === 'missing-inflow' && why.inflows.length > 0);

export interface VesselInput {
  progress: Exclude<VesselProgress, { kind: 'no-plan' }>;
  /** The period since the latest close, whatever is known of it; null with none closed. */
  period: PlanPeriod | null;
  /** Whether a yearly payment falls in it, known with or without a fact. */
  yearlyDue: boolean;
  /** Whether pay came early cannot be told yet: the journals are not there, or are older than the balances. */
  payUnseen?: boolean;
  today: IsoDate;
  hidden: boolean;
}

/**
 * With the amounts hidden every fact is one and the same picture: half full of
 * a liquid that has no colour of its own, in the words of a plan that keeps. A
 * level, a colour, a date the money lasts to or a reason would each tell one.
 */
export function vesselView(input: VesselInput): VesselView {
  const { progress, period, today, hidden } = input;
  const span = period && {
    ...period,
    passed: Math.min(period.days, Math.max(0, daysBetween(period.from, today) + 1)),
  };
  if (hidden) {
    const { plan } = progress;
    const label = (id: VesselLabel['id'], at: number): VesselLabel => ({ id, at, amount: plan });
    const fact = progress.kind === 'fact' || toldByAmounts(progress.why);
    return {
      kind: fact ? 'fact' : 'plan',
      state: fact ? 'hidden' : 'plan',
      headline: fact ? 'free' : 'planned',
      amount: plan,
      until: fact && span ? span.to : null,
      untilToday: false,
      perDay: fact ? plan : null,
      payToday: [],
      pay: 'known',
      payEarly: [],
      dueToday: false,
      level: 0.5,
      charges: 0,
      today: null,
      paceOn: null,
      gap: false,
      labels: [
        label('plan', 1),
        ...(fact ? [label('gone', 0.78)] : []),
        label('free', 0.5),
        label('charges', 0.16),
      ],
      period: fact ? span : null,
      pace: fact ? { kind: 'hidden' } : null,
      yearly: fact && span && input.yearlyDue ? plan : null,
      usual: null,
      uneven: [],
    };
  }
  return progress.kind === 'fact' ? factView(progress, span, input) : planView(progress);
}

function planView(p: VesselPlan): VesselView {
  const charges = share(p.charges, p.plan);
  return {
    kind: 'plan',
    state: 'plan',
    headline: 'planned',
    amount: p.free,
    until: null,
    untilToday: false,
    perDay: null,
    payToday: [],
    pay: 'known',
    payEarly: [],
    dueToday: false,
    level: p.plan.isZero() ? 0 : 1,
    charges,
    today: null,
    paceOn: null,
    gap: false,
    labels: [
      { id: 'plan', at: 1, amount: p.plan },
      ...(p.free.isZero() ? [] : [{ id: 'free' as const, at: (1 + charges) / 2, amount: p.free }]),
      ...(p.charges.isZero()
        ? []
        : [{ id: 'charges' as const, at: charges / 2, amount: p.charges }]),
    ],
    period: null,
    pace: null,
    yearly: null,
    usual: null,
    uneven: [],
  };
}

function stateOf(p: PlanWithFact): VesselState {
  if (p.status === 'over') return 'over';
  if (p.cash === 'short' || p.cash === 'tight') return p.cash;
  return p.status;
}

/** The plan here against the one on the Plan screen, past what the yearly payments explain by themselves. */
function usualOf(p: PlanWithFact): Money | null {
  const { currency, amount } = p.yearlyDue;
  const byYearly = Money.of(amount.times(11).div(12), currency);
  const rest = p.plan.subtract(p.usual).andThen((more) => more.subtract(byYearly));
  return rest._unsafeUnwrap().round().isZero() ? null : p.usual;
}

function factView(
  p: PlanWithFact,
  span: VesselView['period'],
  { today, payUnseen }: VesselInput,
): VesselView {
  const due = p.ahead.add(p.reserve)._unsafeUnwrap();
  const level = share(due.add(p.free)._unsafeUnwrap(), p.plan);
  /** Where the liquid would stand if the plan alone set it. */
  const planned = share(p.plan.subtract(p.outflows)._unsafeUnwrap(), p.plan);
  const charges = share(due, p.plan);
  const now = share(p.plan.subtract(p.expected)._unsafeUnwrap(), p.plan);
  const gap = p.free.isNegative();
  /* The money sets the figure, and not the plan. */
  const byCash = p.room !== null && p.room.amount.lt(p.left.amount);
  const inPlan = byCash && !p.left.isNegative();
  const off = p.expected.subtract(p.outflows)._unsafeUnwrap().round();
  const missing = p.payDue || p.payToday.length > 0 || p.payEarly.length > 0;
  const pay = missing ? 'missing' : payUnseen ? 'unseen' : 'known';
  const paceOf = (): Pace | null => {
    if (inPlan) return { kind: 'cash' };
    if (off.isNegative()) return { kind: 'more', amount: positive(off) };
    /* Not «less than planned», nor «just as planned», while the pay is not written down. */
    if (pay !== 'known') return null;
    return off.isZero() ? { kind: 'even' } : { kind: 'less', amount: off };
  };
  const labels: VesselLabel[] = [
    { id: 'plan', at: 1, amount: p.plan },
    { id: 'gone', at: (1 + Math.max(planned, charges)) / 2, amount: p.outflows },
    { id: 'today', at: now, amount: null },
  ];
  /* Over the liquid: the plan has it and the accounts do not. */
  if (inPlan) labels.push({ id: 'left', at: (planned + level) / 2, amount: p.left });
  /* The liquid over the charges is the figure of the headline, and says so. */
  if (!gap && !p.free.isZero())
    labels.push({ id: 'free', at: (level + charges) / 2, amount: p.free });
  if (!due.isZero()) labels.push({ id: 'charges', at: Math.min(level, charges) / 2, amount: due });
  return {
    kind: 'fact',
    state: stateOf(p),
    headline: !gap ? 'free' : byCash ? 'unpaid' : 'missing',
    amount: positive(p.free),
    until: p.until,
    untilToday: p.until === today,
    perDay: p.until === today || missing ? null : p.perDay,
    payToday: p.payToday,
    pay,
    payEarly: p.payEarly,
    dueToday: p.dueToday,
    level,
    charges,
    today: now,
    paceOn: p.expectedOn < today ? p.expectedOn : null,
    gap,
    labels,
    period: span,
    pace: paceOf(),
    yearly: p.yearlyDue.isZero() ? null : p.yearlyDue,
    usual: usualOf(p),
    uneven: p.uneven,
  };
}
