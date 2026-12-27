import { describe, expect, it } from 'vitest';
import {
  LEAST_MONTHS,
  REST,
  maskRelief,
  monthAt,
  niceLimit,
  outline,
  placeLayers,
  reasonLimit,
  reliefBox,
  reliefScale,
  scaleEnd,
  groundRuns,
  spreadMonths,
  wallEnds,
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

  it('leaves room under its end for the upper face of the highest month', () => {
    /* The flattest stage there is: the account on a phone. */
    for (const top of [1000, 926, 5000, 12_000]) {
      const body = bodyOf(month('a', [['USD', top]]));
      const box = reliefBox(390, 150, body);
      expect(top * box.perUnit + box.lean.y).toBeLessThanOrEqual(body.limit * box.perUnit);
    }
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
    const [usd, eur] = placeLayers(body, { perUnit: 0.1, least: 3 });
    expect([usd!.low, usd!.high]).toEqual([0, 80]);
    expect([eur!.low, eur!.high]).toEqual([-20, -0]);
    expect(body.depth).toBe(200);
  });
});

describe('the layers', () => {
  const at = { perUnit: 0.2, least: 3 };
  const body = bodyOf(
    month('a', [
      ['USD', 500],
      ['EUR', 300],
      ['KZT', 8],
      ['UZS', 7],
      ['BTC', 1],
    ]),
  );

  it('are stacked in one order, and the thin ones are one layer as high as they are', () => {
    const [usd, eur, rest, ...more] = placeLayers(body, at);
    expect([usd!.low, usd!.high, eur!.low, eur!.high]).toEqual([0, 100, 100, 160]);
    expect(rest!.code).toBe(REST);
    expect(rest!.high - rest!.low).toBeCloseTo(16 * 0.2);
    expect([usd!.top, eur!.top, rest!.top]).toEqual([false, false, true]);
    expect(more).toEqual([]);
  });

  it('never draw a hair: it is added to its neighbour, and the pile stays as high as the money', () => {
    const placed = placeLayers(
      bodyOf(
        month('a', [
          ['USD', 500],
          ['BTC', 3],
        ]),
      ),
      at,
    );
    expect(placed.map((l) => l.code)).toEqual(['USD']);
    expect(placed[0]!.high).toBeCloseTo(503 * 0.2);
  });

  it('keep one colour for a currency in every month, not a flicker around the threshold', () => {
    const thin = bodyOf(
      ...[14, 16, 14, 13, 17, 14].map((v, i) =>
        month(`m${i}`, [
          ['USD', 500],
          ['EUR', v],
        ]),
      ),
    );
    const codes = new Set(placeLayers(thin, at).map((l) => l.code));
    expect(codes).toEqual(new Set(['USD', REST]));
  });

  it('do not mix a debt with what is held', () => {
    const placed = placeLayers(
      bodyOf(
        month('a', [
          ['USD', 500],
          ['EUR', -200],
        ]),
      ),
      at,
    );
    expect(placed.map((l) => [l.code, l.low, l.high])).toEqual([
      ['USD', 0, 100],
      ['EUR', -40, -0],
    ]);
  });

  it('come out one at a time, however thin, at the same scale', () => {
    const eur = placeLayers(body, at, 'EUR');
    expect(eur.map((l) => [l.code, l.low, l.high])).toEqual([['EUR', 0, 60]]);
    const btc = placeLayers(body, at, 'BTC');
    expect(btc[0]!.high).toBeCloseTo(0.2);
  });

  it('leave a month nobody wrote down empty', () => {
    expect(placeLayers(bodyOf(month('a', [], 'gap')), at)).toEqual([]);
  });
});

describe('the scale of the reasons', () => {
  it('ends past the largest month, whichever way it went', () => {
    expect(reasonLimit([[900, 40], [-2300], [400, -1200]])).toBe(2500);
    expect(reasonLimit([])).toBe(0);
    expect(reasonLimit([[0, 0], []])).toBe(0);
  });

  it('is not set by one purchase that would leave the other months no bar', () => {
    const ordinary = [[900, 10], [1100, -5], [800], [1200, 60], [1000, 20]];
    expect(reasonLimit([...ordinary, [-40_000, 700]])).toBe(1200);
    expect(reasonLimit([...ordinary, [-9_000, 700]])).toBe(9000);
  });

  it('is set by what was put aside even where the rates hardly moved', () => {
    expect(reasonLimit([[188, 10]])).toBe(200);
    expect(reasonLimit([[188, 10], [3000]])).toBe(3000);
  });

  it('leaves an ordinary month a bar to see: a twelfth of the half at the least', () => {
    for (const odd of [2, 5, 9.9, 10, 11, 100]) {
      const limit = reasonLimit([[1000], [1000], [1000], [1000 * odd]]);
      expect(1000 / limit).toBeGreaterThanOrEqual(1 / 12);
    }
  });
});

it('the end of a scale is written with the digits it needs', () => {
  expect(scaleEnd(60_000, 2)).toEqual({ amount: '60000', scale: 0 });
  expect(scaleEnd(-1.5, 2)).toEqual({ amount: '-1.50', scale: 2 });
  expect(scaleEnd(0.0012, 8)).toEqual({ amount: '0.00120', scale: 5 });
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

  it('keep now wide enough to see while another is read', () => {
    for (const focus of [0, 40, 100]) {
      const now = wide(120, focus, 1).at(-1)!;
      expect(now.half * 2).toBeGreaterThan(7);
    }
  });

  it('stand on a ground that is broken where nobody wrote anything down', () => {
    const slots = wide(12, 11, 0);
    const known = [true, false, false, ...Array<boolean>(9).fill(true)];
    const runs = groundRuns(slots, (i) => known[i]!, box);
    expect(runs).toHaveLength(2);
    expect(runs[0]!.from).toBe(16);
    expect(runs[0]!.to).toBeLessThan(slots[1]!.x);
    expect(runs[1]!.from).toBeGreaterThan(slots[2]!.x);
    expect(runs[1]!.to).toBe(336);
  });

  it('stand at the end when there are fewer than a year of them', () => {
    const slots = wide(2, 1, 0);
    expect(slots[0]!.x).toBeGreaterThan(box.from + ((LEAST_MONTHS - 3) / LEAST_MONTHS) * 320);
  });

  it('leave three empty months in ten years to be seen past the side of the one before', () => {
    for (const width of [390, 1000]) {
      const box = reliefBox(width, 220, { limit: 1, depth: 0 });
      const slots = spreadMonths(120, box, 119, 1);
      const room = slots[64]!.x - slots[64]!.half - (slots[60]!.x + slots[60]!.half);
      expect(room - box.lean.x).toBeGreaterThan(width === 390 ? -1 : 4);
    }
  });

  describe('beside a month with nothing on it', () => {
    /* Ten years on a phone, 2.6 px a month. */
    const box = reliefBox(390, 220, { limit: 1, depth: 0 });
    const slots = spreadMonths(120, box, 119, 1, (i) => i % 12 === 0);
    const right = (i: number) => slots[i]!.x + slots[i]!.half;
    const left = (i: number) => slots[i]!.x - slots[i]!.half;

    it.each([
      ['one', [50]],
      ['three in a row', [50, 51, 52]],
      ['the last of a year', [59]],
      ['the first of a year', [60]],
    ])('a wall leaves more of the place empty than it takes: %s', (_, empty) => {
      const ends = wallEnds(slots, (i) => !empty.includes(i), box.lean);
      const before = empty[0]! - 1;
      const free = left(empty.at(-1)! + 1) - right(before);
      const wall = ends[before]! - right(before);
      expect(wall).toBeGreaterThan(0);
      expect(wall).toBeLessThan(free / 2);
      /* The wall of a month further back is not seen past it either. */
      expect(ends[before - 2]).toBe(ends[before]);
    });

    it('a wall is whole where there is room for it, and where nothing is missing', () => {
      const year = spreadMonths(12, box, 11, 1);
      const ends = wallEnds(year, (i) => i !== 5, box.lean);
      expect(ends[4]! - (year[4]!.x + year[4]!.half)).toBeCloseTo(box.lean.x);
      expect(ends[11]).toBe(Infinity);
    });
  });

  it('stand in years with light between them, and still fit', () => {
    const january = (m: number) => m % 12 === 0;
    const space = (slots: { x: number; half: number }[], i: number) =>
      slots[i]!.x - slots[i]!.half - (slots[i - 1]!.x + slots[i - 1]!.half);
    for (const years of [2, 3, 10]) {
      const slots = spreadMonths(years * 12, box, years * 12 - 1, 1, january);
      expect(space(slots, 12) - space(slots, 11)).toBeGreaterThan(3.5);
      expect(slots.at(-1)!.x + slots.at(-1)!.half).toBeLessThanOrEqual(box.to + 0.01);
    }
  });

  it('give no more than a sixth of the stage to the light between the years, however many', () => {
    const january = (m: number) => m % 12 === 0;
    const slots = spreadMonths(480, box, 479, 1, january);
    const months = slots.reduce((sum, s) => sum + s.half * 2, 0);
    expect(months).toBeGreaterThan(320 * 0.75);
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
