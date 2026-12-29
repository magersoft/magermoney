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
): Money | 'source' | 'rate' | 'empty' {
  let total: Money;
  if (rule.kind === 'income') {
    const source = input.sources.find((s) => s.id === rule.sourceId && isActiveOn(s, input.today));
    if (!source) return 'source';
    const net = input.table.convert(netMonthly(source), input.display.code);
    if (net.isErr()) return 'rate';
    total = net.value.multiply(12).multiply(new Decimal(rule.percent).div(100));
  } else {
    const plan = monthPlan({ ...input, sources: [] });
    if (plan.unconvertible.length) return 'rate';
    total = plan.plannedOutgo.multiply(rule.months);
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

/** The caller supplies active accounts only. A null share means that the
 * split depends on a target or conversion we cannot price. */
export function allocateGoals(
  goals: readonly GoalClaim[],
  accounts: readonly Pot[],
  table: RateTable,
): Map<string, Map<string, Money | null>> {
  const ordered = [...goals].sort(goalPriority);
  const remaining = new Map<string, Money | null>(accounts.map((a) => [a.id, a.balance]));
  const result = new Map<string, Map<string, Money | null>>();
  const pots = [...accounts]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((a) => ({
      ...a,
      owners: ordered.filter((g) => a.goalIds.includes(g.id)),
    }));
  for (const goal of ordered) {
    const shares = new Map<string, Money | null>();
    result.set(goal.id, shares);
    let need = goal.target;
    const take = (id: string, part: Money | null) => {
      shares.set(id, part);
      if (!need || !part) {
        need = null;
        return;
      }
      const converted = table.convert(part, need.currency.code);
      need = converted.isOk() ? need.subtract(converted.value)._unsafeUnwrap() : null;
    };
    const mine = pots.filter((a) => a.owners.includes(goal));
    for (const a of mine) if (a.owners.length === 1) take(a.id, a.balance);
    for (const a of mine) {
      if (a.owners.length === 1) continue;
      const left = remaining.get(a.id)!;
      if (a.owners.at(-1) === goal) {
        take(a.id, left);
        continue;
      }
      const part = portion(need, left, table);
      take(a.id, part);
      remaining.set(a.id, part && left.subtract(part)._unsafeUnwrap());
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
