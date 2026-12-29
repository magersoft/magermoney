import type { Money } from '@magermoney/domain';
import type { ExpenseGroup } from '../application/expense-groups';

/** Only the drawing gets floats. Keep a small, cool palette, with a gap at every boundary. */
const hues = [262, 185, 305, 220, 280, 160];
export function sharesOf(groups: ExpenseGroup[], whole: Money, hidden: boolean, limits: string) {
  return groups.map((group, index) => {
    const share = hidden || whole.isZero() ? 0 : group.total.amount.div(whole.amount).toNumber();
    return {
      ...group,
      id: group.category.id,
      name: group.limits.length ? limits : group.category.name,
      share,
      percent: share > 0 && share < 0.005 ? '<1%' : Math.round(share * 100) + '%',
      tint: { '--mm-segment-hue': String(hues[index % hues.length]) },
    };
  });
}
export type Share = ReturnType<typeof sharesOf>[number];
