import { niceLimit, reasonLimit } from '@/shared/relief';

/**
 * How far the bars of Saved reach above and below zero, in the display
 * currency. For drawing only: the one place an amount is a float (ADR 0001).
 */
export interface SavedScale {
  up: number;
  down: number;
}

const above = (v: number) => v;
const below = (v: number) => -v;
const most = (values: readonly number[], side: (v: number) => number) =>
  Math.max(0, ...values.map(side));

/**
 * One scale for every year, so a bar of 2024 is measured with the same ruler
 * as one of 2026. A flat bought once would leave the ordinary months no bar to
 * see, so by the rule of the relief's reasons (`reasonLimit`) it does not set
 * the common scale; the year it happened in reaches far enough to show it
 * whole. There is room below zero only if some month went there.
 */
export function savedScale(all: readonly number[], ofYear: readonly number[]): SavedScale {
  const common = reasonLimit(all.map((v) => [v]));
  const ordinary = all.filter((v) => Math.abs(v) <= common);
  const reach = (side: (v: number) => number) =>
    Math.max(niceLimit(most(ordinary, side)), niceLimit(most(ofYear, side)));
  return { up: reach(above), down: reach(below) };
}

/** Where a bar stands on the scale, as shares of its whole length counted from the low end. */
export function barOn(
  { up, down }: SavedScale,
  value: number,
): { zero: number; size: number; below: boolean } {
  const whole = up + down;
  if (whole === 0) return { zero: 0, size: 0, below: false };
  return { zero: down / whole, size: Math.abs(value) / whole, below: value < 0 };
}
