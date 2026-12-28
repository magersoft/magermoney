import {
  daysBetween,
  daysInMonth,
  parseIso,
  perDay,
  type IsoDate,
  type Money,
  type NoFactReason,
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
  id: 'plan' | 'gone' | 'today' | 'free' | 'left' | 'missing' | 'charges';
  /** Where on the glass it points, 0 is the bottom and 1 the rim. */
  at: number;
  amount: Money | null;
}

export type Pace =
  | { kind: 'less' | 'more'; amount: Money }
  | { kind: 'even' | 'hidden' }
  /** The plan leaves more than there is to spend it from. */
  | { kind: 'cash'; left: Money; perDay: Money | null };

/** Everything the vessel shows. The text, the drawing and the scene are made of this and nothing else. */
export interface VesselView {
  kind: 'fact' | 'plan';
  state: VesselState;
  /** What the large figure is: free, short of the plan, short of the charges, or free by the plan alone. */
  headline: 'free' | 'missing' | 'unpaid' | 'planned';
  /** Never negative: the headline says which way. */
  amount: Money;
  until: IsoDate | null;
  /** Shares of the glass. Floats from here on, for drawing only (ADR 0001). */
  level: number;
  charges: number;
  today: number | null;
  /** The charges ahead stand higher than what is left: the gap is hatched. */
  gap: boolean;
  labels: VesselLabel[];
  period: (PlanPeriod & { passed: number }) | null;
  pace: Pace | null;
  /** Yearly payments that fall in the period, inside the plan in full. */
  yearly: Money | null;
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

export interface VesselInput {
  progress: Exclude<VesselProgress, { kind: 'no-plan' }>;
  /** The period since the latest close, whatever is known of it; null with none closed. */
  period: PlanPeriod | null;
  /** Whether a yearly payment falls in it, known with or without a fact. */
  yearlyDue: boolean;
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
    const fact = progress.kind === 'fact' || TOLD_BY_AMOUNTS.has(progress.why.code);
    return {
      kind: fact ? 'fact' : 'plan',
      state: fact ? 'hidden' : 'plan',
      headline: fact ? 'free' : 'planned',
      amount: plan,
      until: fact && span ? span.to : null,
      level: 0.5,
      charges: 0,
      today: null,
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
    };
  }
  return progress.kind === 'fact' ? factView(progress, span) : planView(progress, today);
}

function planView(p: VesselPlan, today: IsoDate): VesselView {
  const charges = share(p.charges, p.plan);
  const { year, month } = parseIso(today);
  return {
    kind: 'plan',
    state: 'plan',
    headline: 'planned',
    amount: p.free,
    until: null,
    level: p.plan.isZero() ? 0 : 1,
    charges,
    today: null,
    gap: false,
    labels: [
      { id: 'plan', at: 1, amount: p.plan },
      ...(p.free.isZero()
        ? []
        : [
            {
              id: 'free' as const,
              at: (1 + charges) / 2,
              amount: perDay(p.free, daysInMonth(year, month)),
            },
          ]),
      ...(p.charges.isZero()
        ? []
        : [{ id: 'charges' as const, at: charges / 2, amount: p.charges }]),
    ],
    period: null,
    pace: null,
    yearly: null,
  };
}

function stateOf(p: PlanWithFact): VesselState {
  if (p.status === 'over') return 'over';
  if (p.cash === 'short' || p.cash === 'tight') return p.cash;
  return p.status;
}

function factView(p: PlanWithFact, span: VesselView['period']): VesselView {
  const due = p.ahead.add(p.reserve)._unsafeUnwrap();
  const level = share(p.plan.subtract(p.outflows)._unsafeUnwrap(), p.plan);
  const charges = share(due, p.plan);
  const today = share(p.plan.subtract(p.expected)._unsafeUnwrap(), p.plan);
  const gap = p.left.isNegative();
  /* The money sets the figure, and not the plan. */
  const byCash = p.room !== null && p.room.amount.lt(p.left.amount);
  const off = p.expected.subtract(p.outflows)._unsafeUnwrap().round();
  const middle = (level + charges) / 2;
  const labels: VesselLabel[] = [
    { id: 'plan', at: 1, amount: p.plan },
    { id: 'gone', at: (1 + (gap ? Math.max(level, charges) : level)) / 2, amount: p.outflows },
    { id: 'today', at: today, amount: null },
  ];
  if (gap) labels.push({ id: 'missing', at: middle, amount: positive(p.left) });
  else if (byCash) labels.push({ id: 'left', at: middle, amount: p.left });
  else if (p.perDay) labels.push({ id: 'free', at: middle, amount: p.perDay });
  if (!due.isZero()) labels.push({ id: 'charges', at: Math.min(level, charges) / 2, amount: due });
  return {
    kind: 'fact',
    state: stateOf(p),
    headline: !p.free.isNegative() ? 'free' : byCash ? 'unpaid' : 'missing',
    amount: positive(p.free),
    until: p.until,
    level,
    charges,
    today,
    gap,
    labels,
    period: span,
    pace:
      byCash && !gap
        ? { kind: 'cash', left: p.left, perDay: p.perDay }
        : off.isZero()
          ? { kind: 'even' }
          : { kind: off.isNegative() ? 'more' : 'less', amount: positive(off) },
    yearly: p.yearlyDue.isZero() ? null : p.yearlyDue,
  };
}
