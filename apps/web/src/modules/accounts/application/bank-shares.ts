import type { Money } from '@magermoney/domain';
import { wholePercents } from '@/shared/money/shares';
import type { ProviderSection } from './account-list';

export type ShareLabel = number | 'under' | 'debt' | 'noRate';
export interface Segment {
  index: number;
  share: number;
  percent: number | 'under' | null;
  value: Money | null;
}
export interface BankShares {
  segments: Segment[];
  rest: Segment[];
  labels: ShareLabel[];
  debts: number[];
  largest: number;
}

function worth(section: ProviderSection) {
  let sum: Money | null = null;
  for (const row of section.rows) {
    const part = row.converted === undefined ? row.balance : row.converted;
    if (part) sum = sum ? sum.add(part)._unsafeUnwrap() : part;
  }
  return sum;
}

/** Work from the filtered rows before rounding. Only ratios used for layout and wholePercents leave decimal arithmetic. */
export function bankShares(
  sections: readonly ProviderSection[],
  hidden: boolean,
): BankShares | null {
  if (sections.length < 2) return null;
  if (hidden)
    return {
      segments: sections.map((_, index) => ({ index, share: 1, percent: null, value: null })),
      rest: [],
      labels: [],
      debts: [],
      largest: 0,
    };
  const values = sections.map(worth);
  const positive = values.flatMap((value, index) =>
    value?.amount.gt(0) ? [{ value, index }] : [],
  );
  if (positive.length < 2) return null;
  const sum = positive.map((x) => x.value).reduce((a, b) => a.add(b)._unsafeUnwrap());
  const fractions = positive.map((x) => x.value.amount.div(sum.amount).toNumber());
  const percents = wholePercents(fractions);
  const labels: ShareLabel[] = values.map((v) => (!v ? 'noRate' : v.isNegative() ? 'debt' : 0));
  const debts = labels.flatMap((x, i) => (x === 'debt' ? [i] : []));
  const parts = positive.map(({ value, index }, i) => {
    const percent = percents[i]!;
    labels[index] = percent;
    return { index, value, percent, share: fractions[i]! };
  });
  const top = parts.toSorted((a, b) => b.value.amount.comparedTo(a.value.amount)).slice(0, 3);
  const rest = parts.filter(
    (p) => !top.includes(p) && p.value.amount.times(100).lt(sum.amount.times(3)),
  );
  const largest = top[0]!;
  if (rest.length < 2)
    return { segments: parts, rest: [], labels, debts, largest: parts.indexOf(largest) };
  const own = parts.filter((p) => !rest.includes(p));
  const value = rest.map((x) => x.value).reduce((a, b) => a.add(b)._unsafeUnwrap());
  const remaining = 100 - own.reduce((n, x) => n + (x.percent === 'under' ? 0 : x.percent), 0);
  const others: Segment = {
    index: -1,
    value,
    share: value.amount.div(sum.amount).toNumber(),
    percent: value.amount.times(100).lt(sum.amount) ? 'under' : remaining,
  };
  return { segments: [...own, others], rest, labels, debts, largest: own.indexOf(largest) };
}
