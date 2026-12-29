import Decimal from 'decimal.js';
import { isActiveOn } from './active-period.js';
import { netMonthly } from './income-source.js';
import { Money } from './money.js';
import { monthPlan } from './plan-read-models.js';
import type { RateTable } from './rate-table.js';

export type GoalRule =
  { kind: 'expenses'; months: number } | { kind: 'income'; sourceId: string; percent: string };

export function liveTarget(
  rule: GoalRule,
  input: Parameters<typeof monthPlan>[0],
): Money | 'source' | 'future' | 'separate' | 'rate' | 'empty' {
  let total: Money;
  if (rule.kind === 'income') {
    const source = input.sources.find((s) => s.id === rule.sourceId);
    if (source?.separate) return 'separate';
    if (source && source.activeFrom > input.today) return 'future';
    if (!source || !isActiveOn(source, input.today)) return 'source';
    const net = input.table.convert(netMonthly(source), input.display.code);
    if (net.isErr()) return 'rate';
    total = net.value.multiply(12).multiply(new Decimal(rule.percent).div(100));
  } else {
    // Annualise first so a twelfth of a yearly bill is never rounded twelve times.
    const plan = monthPlan({
      ...input,
      sources: [],
      expenses: input.expenses.map((e) => ({
        ...e,
        period: 'monthly',
        amount: e.period === 'yearly' ? e.amount : e.amount.multiply(12),
      })),
      budgets: input.budgets.map((b) => ({ ...b, monthlyLimit: b.monthlyLimit.multiply(12) })),
    });
    if (plan.unconvertible.length) return 'rate';
    total = Money.of(plan.plannedOutgo.amount.times(rule.months).div(12), input.display);
  }
  const rounded = total.round();
  return rounded.isZero() ? 'empty' : rounded;
}

export interface GoalClaim {
  id: string;
  sortOrder: number;
  target: Money | null;
}

interface Pot {
  id: string;
  balance: Money;
  goalIds: readonly string[];
}

export const goalPriority = (
  a: Pick<GoalClaim, 'sortOrder' | 'id'>,
  b: Pick<GoalClaim, 'sortOrder' | 'id'>,
): number => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id);

export class GoalShares extends Map<string, Money | null> {
  rounding?: Money;
  blockedBy: string | undefined;
}

/** The caller supplies active accounts only. A null share means that the
 * split depends on a target or conversion we cannot price. */
export function allocateGoals(
  goals: readonly GoalClaim[],
  accounts: readonly Pot[],
  table: RateTable,
): Map<string, GoalShares> {
  const ordered = [...goals].sort(goalPriority);
  const remaining = new Map<string, Money | null>(accounts.map((a) => [a.id, a.balance]));
  const result = new Map<string, GoalShares>();
  const blockers = new Map<string, string>();
  const pots = [...accounts]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((a) => ({
      ...a,
      owners: ordered.filter((g) => a.goalIds.includes(g.id)),
    }));
  for (const goal of ordered) {
    const shares = new GoalShares();
    result.set(goal.id, shares);
    let need = goal.target;
    const take = (id: string, part: Money | null) => {
      shares.set(id, part);
      if (!part) shares.blockedBy ??= blockers.get(id);
      if (!need || !part) {
        need = null;
        return;
      }
      const converted = table.convert(part, need.currency.code);
      need = converted.isOk() ? need.subtract(converted.value)._unsafeUnwrap() : null;
    };
    const mine = pots.filter((a) => a.owners.includes(goal));
    for (const a of mine) if (a.owners.length === 1) take(a.id, a.balance);
    // Spend first where the next claimant has the least priority.
    const next = (a: (typeof mine)[number]) => a.owners[a.owners.indexOf(goal) + 1];
    mine.sort((a, b) => {
      const x = next(a),
        y = next(b);
      return x && y ? goalPriority(y, x) : x ? 1 : y ? -1 : 0;
    });
    for (const a of mine) {
      if (a.owners.length === 1) continue;
      const left = remaining.get(a.id)!;
      const last = a.owners.at(-1) === goal;
      const part = last
        ? left
        : !left && need?.amount.lte(0)
          ? Money.zero(a.balance.currency)
          : portion(need, left, table);
      if (!part && left) blockers.set(a.id, shares.blockedBy ?? goal.id);
      if (part && left && need && need.amount.gt(0) && left.amount.gt(0)) {
        const unit = Money.of(new Decimal(10).pow(-left.currency.scale), left.currency);
        const converted = table.convert(unit, need.currency.code);
        if (converted.isOk()) shares.rounding = converted.value;
      }
      take(a.id, part);
      if (left) remaining.set(a.id, part && left.subtract(part)._unsafeUnwrap());
    }
  }
  return result;
}

function portion(need: Money | null, left: Money | null, table: RateTable): Money | null {
  if (!left) return null;
  if (left.amount.lte(0) || need?.amount.lte(0)) return Money.zero(left.currency);
  if (!need) return null;
  const price = table.convert(need, left.currency.code);
  if (price.isErr()) return null;
  if (price.value.amount.gte(left.amount)) return left;
  return Money.of(
    price.value.amount.toDecimalPlaces(left.currency.scale, Decimal.ROUND_DOWN),
    left.currency,
  );
}
