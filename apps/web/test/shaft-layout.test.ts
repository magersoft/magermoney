import { describe, expect, it } from 'vitest';
import {
  discAt,
  maskBody,
  placeDiscs,
  stageBox,
  type ShaftBody,
  type ShareDisc,
} from '@/shared/shaft/layout';

const tint = { l: 0.5, c: 0.1, h: 200 };
const share = (id: string, weight: number): ShareDisc => ({ id, weight, tint });
const shares = (...discs: ShareDisc[]): ShaftBody => ({ kind: 'shares', discs });
const width = (d: { from: number; to: number }) => d.to - d.from;

describe('a body of shares', () => {
  it('fills the shaft from end to end, whatever the discs are worth', () => {
    const placed = placeDiscs(shares(share('USD', 700), share('EUR', 200), share('RUB', 100)));

    expect(placed[0]!.from).toBe(0);
    expect(placed.at(-1)!.to).toBeCloseTo(1, 9);
  });

  it('gives a disc the thickness of its share', () => {
    const [usd, eur] = placeDiscs(shares(share('USD', 300), share('EUR', 100)));

    expect(width(usd!) / width(eur!)).toBeCloseTo(3, 6);
  });

  it('keeps the smallest holding wide enough to see, and the big ones in proportion', () => {
    const placed = placeDiscs(
      shares(share('USD', 6000), share('EUR', 3000), share('GEL', 1), share('KZT', 2)),
    );
    const by = Object.fromEntries(placed.map((d) => [d.id, width(d)]));

    expect(by['GEL']!).toBeGreaterThanOrEqual(0.024);
    expect(by['KZT']!).toBeGreaterThanOrEqual(0.024);
    expect(by['USD']! / by['EUR']!).toBeCloseTo(2, 6);
    expect(placed.at(-1)!.to).toBeCloseTo(1, 9);
  });

  it('never overlaps two discs, even with every currency held', () => {
    const many = Array.from({ length: 24 }, (_, i) => share(`C${i}`, i === 0 ? 1e6 : 1));
    const placed = placeDiscs(shares(...many));

    expect(placed).toHaveLength(24);
    for (let i = 1; i < placed.length; i += 1)
      expect(placed[i]!.from).toBeGreaterThan(placed[i - 1]!.to);
    expect(placed.at(-1)!.to).toBeCloseTo(1, 6);
  });

  it('leaves out what has no size: a debt, a zero, an amount without a rate', () => {
    const placed = placeDiscs(
      shares(share('USD', 5), share('EUR', 0), share('RUB', -3), share('GEL', Number.NaN)),
    );

    expect(placed.map((d) => d.id)).toEqual(['USD']);
  });

  it('is a bare shaft when nothing is held', () => {
    expect(placeDiscs(shares())).toEqual([]);
  });

  it('parts the picked disc from its neighbours and dims the rest', () => {
    const body = shares(share('USD', 5), share('EUR', 3), share('RUB', 2));
    const resting = placeDiscs(body);
    const picked = placeDiscs(body, 'EUR');

    expect(picked.map((d) => d.lit)).toEqual([false, true, false]);
    expect(picked[1]!.radius).toBeGreaterThan(picked[0]!.radius);
    expect(picked[1]!.from - picked[0]!.to).toBeGreaterThan(resting[1]!.from - resting[0]!.to);
  });

  it('dims nothing for a currency that is not there', () => {
    const placed = placeDiscs(shares(share('USD', 5), share('EUR', 3)), 'BTC');

    expect(placed.every((d) => d.lit)).toBe(true);
  });
});

describe('a body of slots', () => {
  const year = (...heights: number[]): ShaftBody => ({
    kind: 'slots',
    slots: 12,
    discs: heights.map((height, slot) => ({ id: `m${slot}`, slot, height, tint })),
  });

  it('gives every month the same place and leaves the rest of the shaft bare', () => {
    const placed = placeDiscs(year(0.2, 0.6, 1));

    expect(placed).toHaveLength(3);
    expect(placed.at(-1)!.to).toBeLessThan(3 / 12);
    expect(width(placed[0]!)).toBeCloseTo(width(placed[2]!), 9);
  });

  it('makes the radius the size, and never thinner than the shaft', () => {
    const [none, half, full] = placeDiscs(year(0, 0.5, 1));

    expect(none!.radius).toBeGreaterThan(0.1);
    expect(half!.radius).toBeGreaterThan(none!.radius);
    expect(full!.radius).toBe(1);
  });

  it('ignores a disc that is off the shaft', () => {
    expect(
      placeDiscs({ kind: 'slots', slots: 2, discs: [{ id: 'x', slot: 2, height: 1, tint }] }),
    ).toEqual([]);
  });
});

describe('a body while amounts are hidden', () => {
  it('draws every currency alike, in an order that is not their size', () => {
    const placed = placeDiscs(
      maskBody(shares(share('USD', 900), share('BTC', 90), share('EUR', 10))),
    );

    expect(placed.map((d) => d.id)).toEqual(['BTC', 'EUR', 'USD']);
    expect(width(placed[0]!)).toBeCloseTo(width(placed[2]!), 9);
  });

  it('draws every month alike', () => {
    const placed = placeDiscs(
      maskBody({
        kind: 'slots',
        slots: 3,
        discs: [
          { id: 'a', slot: 0, height: 0.1, tint },
          { id: 'b', slot: 1, height: 1, tint },
        ],
      }),
    );

    expect(placed[0]!.radius).toBe(placed[1]!.radius);
  });
});

describe('the stage', () => {
  it('keeps the whole body, faces included, inside the edges', () => {
    const box = stageBox(390, 216, 16);

    expect(box.from - box.radius * 0.41).toBeGreaterThanOrEqual(16);
    expect(box.to + box.radius * 0.41).toBeLessThanOrEqual(390 - 16);
    expect(box.radius * 2).toBeLessThan(216);
  });

  it('finds the disc under a finger, and nothing beside the body', () => {
    const placed = placeDiscs(shares(share('USD', 1), share('EUR', 1)));
    const box = stageBox(390, 216);

    expect(discAt(box.from + 20, placed, box)).toBe('USD');
    expect(discAt(box.to - 20, placed, box)).toBe('EUR');
    expect(discAt(box.to + 60, placed, box)).toBeNull();
  });
});
