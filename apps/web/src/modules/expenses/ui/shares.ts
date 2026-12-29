import { Decimal, Money } from '@magermoney/domain';
import type { ExpenseGroup } from '../application/expense-groups';

/** Largest remainders in display currency. The Plan, order and percentages
 * always use the exact totals. Resolve ties independently of manual order. */
function displayedTotals(groups: ExpenseGroup[], whole: Money) {
  const { currency } = whole;
  const unit = new Decimal('1e-' + currency.scale);
  let left = whole.round().amount;
  const amounts = new Map<ExpenseGroup, Money>();
  const fractions = groups
    .filter((g) => g.priced)
    .map((group) => {
      const floor = group.total.amount.toDecimalPlaces(currency.scale, Decimal.ROUND_FLOOR);
      amounts.set(group, Money.of(floor, currency));
      left = left.minus(floor);
      return { group, floor, fraction: group.total.amount.minus(floor) };
    });
  fractions.sort(
    (a, b) => b.fraction.cmp(a.fraction) || a.group.category.id.localeCompare(b.group.category.id),
  );
  for (const { group, floor } of fractions) {
    if (left.lte(0)) break;
    amounts.set(group, Money.of(floor.plus(unit), currency));
    left = left.minus(unit);
  }
  return amounts;
}

// Alternate blue and violet. Count only drawn arcs when closing the seam.
const hues = [262, 214, 305, 233, 284, 210];
export function sharesOf(groups: ExpenseGroup[], whole: Money, hidden: boolean, limits: string) {
  const totals = hidden ? undefined : displayedTotals(groups, whole);
  const count = hidden ? 0 : groups.filter((g) => !g.total.isZero()).length;
  let index = 0;
  return groups.map((group) => {
    const share = hidden || whole.isZero() ? 0 : group.total.amount.div(whole.amount).toNumber();
    const hue =
      index === count - 1 && index % hues.length === 0 && index > 0
        ? hues[2]
        : hues[index % hues.length];
    if (share > 0) index++;
    return {
      ...group,
      shown: totals?.get(group) ?? group.total,
      id: group.category.id,
      name: group.limits.length ? limits : group.category.name,
      share,
      percent: share > 0 && share < 0.005 ? '<1%' : Math.round(share * 100) + '%',
      tint: { '--mm-segment-hue': String(hue) },
    };
  });
}
export type Share = ReturnType<typeof sharesOf>[number];
