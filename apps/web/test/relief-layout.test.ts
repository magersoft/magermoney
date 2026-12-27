import { describe, expect, it } from 'vitest';
import {
  LEAST_MONTHS,
  maskRelief,
  monthAt,
  niceLimit,
  outline,
  placeLayers,
  reliefBox,
  reliefScale,
  spreadMonths,
  type ReliefBody,
  type ReliefMonth,
} from '../src/shared/relief/layout.js';

const month = (id: string, layers: [string | null, number][], state = 'closed') =>
  ({ id, state, layers: layers.map(([code, value]) => ({ code, value })) }) as ReliefMonth;
const bodyOf = (...months: ReliefMonth[]): ReliefBody => ({ months, ...reliefScale(months) });
const heights = (body: ReliefBody) => outline(body, reliefBox(358, 220, body).perUnit);

describe('the scale', () => {
  it('ends at a round amount everything fits under', () => {
    expect(niceLimit(98_400)).toBe(100_000);
    expect(niceLimit(100_000)).toBe(100_000);
    expect(niceLimit(100_001)).toBe(120_000);
    expect(niceLimit(0.031)).toBeCloseTo(0.04);
    expect(niceLimit(0)).toBe(0);
  });

  it('starts at zero: twice the money is twice as high, and a twentieth more is a twentieth higher', () => {
    const [a, b, c] = heights(
      bodyOf(month('a', [['USD', 1000]]), month('b', [['USD', 1050]]), month('c', [['USD', 2000]])),
    ) as [number, number, number];
    expect(b / a).toBeCloseTo(1.05);
    expect(c / a).toBeCloseTo(2);
  });

  it('is the same for every month, however the parts lie', () => {
    const [split, whole] = heights(
      bodyOf(
        month('a', [
          ['USD', 300],
          ['EUR', 700],
        ]),
        month('b', [[null, 1000]]),
      ),
    ) as [number, number];
    expect(split).toBeCloseTo(whole);
  });

  it('goes below zero for a debt, on the same px per unit', () => {
    const body = bodyOf(
      month('a', [
        ['USD', 800],
        ['EUR', -200],
      ]),
    );
    const [usd, eur] = placeLayers(body, 0.1);
    expect([usd!.low, usd!.high]).toEqual([0, 80]);
    expect([eur!.low, eur!.high]).toEqual([-20, -0]);
    expect(body.depth).toBe(200);
  });
});

describe('the layers', () => {
  const body = bodyOf(
    month('a', [
      ['USD', 500],
      ['EUR', 300],
      ['BTC', 1],
    ]),
  );

  it('are stacked in one order, and a sliver stays a sliver', () => {
    const [usd, eur, btc] = placeLayers(body, 0.2);
    expect([usd!.low, usd!.high, eur!.low, eur!.high]).toEqual([0, 100, 100, 160]);
    expect(btc!.high - btc!.low).toBeCloseTo(0.2);
    expect([usd!.top, eur!.top, btc!.top]).toEqual([false, false, true]);
  });

  it('come down to zero one at a time, at the same scale', () => {
    const [usd, eur] = placeLayers(body, 0.2, 'EUR');
    expect(usd!.high - usd!.low).toBe(0);
    expect([eur!.low, eur!.high]).toEqual([0, 60]);
  });

  it('leave a month nobody wrote down empty', () => {
    expect(placeLayers(bodyOf(month('a', [], 'gap')), 1)).toEqual([]);
  });
});

describe('the months across the stage', () => {
  const box = { from: 16, to: 336 };
  const wide = (n: number, focus: number, open: number) => spreadMonths(n, box, focus, open);

  it('keep inside it whichever one is open', () => {
    for (const n of [1, 7, 12, 60, 130])
      for (const focus of [0, Math.floor(n / 2), n - 1]) {
        const slots = wide(n, focus, 1);
        expect(slots).toHaveLength(n);
        expect(slots[0]!.x - slots[0]!.half).toBeGreaterThanOrEqual(box.from - 0.01);
        expect(slots.at(-1)!.x + slots.at(-1)!.half).toBeLessThanOrEqual(box.to + 0.01);
      }
  });

  it('open the one being read, wide enough to see on a phone after ten years', () => {
    const slots = wide(120, 60, 1);
    expect(slots[60]!.half * 2).toBeGreaterThan(9);
    expect(slots[20]!.half * 2).toBeLessThan(3);
  });

  it('stand at the end when there are fewer than a year of them', () => {
    const slots = wide(2, 1, 0);
    expect(slots[0]!.x).toBeGreaterThan(box.from + ((LEAST_MONTHS - 3) / LEAST_MONTHS) * 320);
  });

  it('are found under a finger by the even grid', () => {
    expect(monthAt(17, 120, box)).toBe(0);
    expect(monthAt(335, 120, box)).toBe(119);
    expect(monthAt(176, 120, box)).toBe(60);
    expect(monthAt(-50, 120, box)).toBe(0);
    expect(monthAt(400, 120, box)).toBe(119);
    expect(monthAt(20, 2, box)).toBe(0);
  });
});

it('hidden amounts leave the same picture for anyone', () => {
  const one = maskRelief(bodyOf(month('a', [['USD', 5]]), month('b', [['EUR', 900]])));
  const two = maskRelief(bodyOf(month('a', [['BTC', 1]]), month('b', [], 'gap')));
  expect(one).toEqual(two);
});
