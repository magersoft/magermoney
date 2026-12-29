import type { Decimal } from '@magermoney/domain';

/** The visible whole percentages leave a remainder only if none of them reads '<1 %'. */
export function foldedPercent(
  part: Decimal,
  total: Decimal,
  visible: readonly (number | 'under')[],
): number | 'under' {
  const scaled = part.times(100);
  if (scaled.lt(total)) return 'under';
  let remaining = 100;
  for (const percent of visible) {
    if (percent === 'under') return scaled.div(total).round().toNumber();
    remaining -= percent;
  }
  return remaining;
}

/**
 * Shares of one whole as whole per cent that add up to a hundred: the points
 * lost in rounding down go to the largest remainders. A share under one per
 * cent is 'under' and not a nought, and the others leave it its place, so
 * nothing says «100 %» beside it.
 */
export function wholePercents(shares: readonly number[]): (number | 'under')[] {
  const small = (s: number) => s > 0 && s < 0.01;
  const under = shares.filter(small).reduce((sum, s) => sum + s, 0) * 100;
  const kept = under ? Math.max(1, Math.round(under)) : 0;
  const parts = shares.map((s) => (small(s) ? 0 : s * 100));
  /* A share a float cannot tell from the whole is still not the whole beside another. */
  const whole = parts.map((p) => Math.min(Math.floor(p), 100 - kept));
  const total = parts.reduce((sum, p) => sum + p, 0);
  let left = total ? 100 - kept - whole.reduce((sum, p) => sum + p, 0) : 0;
  const byRemainder = parts
    .map((p, i) => ({ i, rest: p - whole[i]!, p }))
    .filter((x) => x.p > 0)
    .sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (const { i } of byRemainder) {
    if (left <= 0) break;
    whole[i]! += 1;
    left -= 1;
  }
  return shares.map((s, i) => (small(s) ? 'under' : whole[i]!));
}
