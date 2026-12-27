import { describe, expect, it } from 'vitest';
import {
  changeMarks,
  maskBody,
  placeDiscs,
  type ChangeBody,
  type PlacedDisc,
} from '../src/shared/shaft/layout';

const STEEL = { l: 0.7, c: 0, h: 0 };
const body = (before: number, saved: number, rates: number, cuts: number[] = []): ChangeBody => ({
  kind: 'change',
  before,
  cuts,
  tint: STEEL,
  moves: [
    { id: 'saved', amount: saved, tint: { l: 0.6, c: 0.1, h: 170 } },
    { id: 'rates', amount: rates, tint: STEEL, knurled: true },
  ],
});
const by = (placed: PlacedDisc[], id: string) => placed.find((d) => d.id === id);
/** Where the full-width body stops: what there is now. */
const end = (placed: PlacedDisc[]) =>
  Math.max(...placed.filter((d) => d.radius === 1).map((d) => d.to));

describe('the capital since a close, on the shaft', () => {
  it('ends past the mark when there is more, and short of it when there is less', () => {
    const more = body(50_000, 3_000, -500);
    const less = body(50_000, -3_000, 500);
    expect(end(placeDiscs(more))).toBeGreaterThan(changeMarks(more).mark);
    expect(end(placeDiscs(less))).toBeLessThan(changeMarks(less).mark);
  });

  it('ends on the mark when nothing moved', () => {
    const same = body(50_000, 0, 0);
    expect(end(placeDiscs(same))).toBeCloseTo(changeMarks(same).mark, 5);
    expect(placeDiscs(same).some((d) => d.id === 'saved' || d.id === 'rates')).toBe(false);
  });

  it('puts on a disc for each gain, one after the other, to scale', () => {
    const placed = placeDiscs(body(50_000, 3_000, 1_000));
    const saved = by(placed, 'saved')!;
    const rates = by(placed, 'rates')!;
    expect(saved.radius).toBe(1);
    expect(rates.from).toBeGreaterThanOrEqual(saved.to);
    expect((saved.to - saved.from) / (rates.to - rates.from)).toBeCloseTo(3, 0);
    expect(rates.knurled).toBe(true);
  });

  it('turns a loss down to a neck past the end, in the place of what was lost', () => {
    const placed = placeDiscs(body(50_000, 3_000, -1_000));
    const saved = by(placed, 'saved')!;
    const rates = by(placed, 'rates')!;
    expect(rates.radius).toBeLessThan(0.6);
    expect(rates.from).toBeGreaterThanOrEqual(saved.to);
    expect(rates.arrives).toBe('cut');
    expect(saved.arrives).toBe('added');
  });

  it('shows two losses as two necks between the end and the mark', () => {
    const both = body(50_000, -2_000, -1_000);
    const placed = placeDiscs(both);
    const saved = by(placed, 'saved')!;
    const rates = by(placed, 'rates')!;
    for (const d of [saved, rates]) {
      expect(d.radius).toBeLessThan(0.6);
      expect(d.to).toBeLessThanOrEqual(changeMarks(both).mark + 1e-9);
    }
    expect(end(placed)).toBeLessThanOrEqual(Math.min(saved.from, rates.from));
  });

  it('keeps a small change small: one per mille does not look like a tenth', () => {
    const width = (b: ChangeBody) => {
      const d = by(placeDiscs(b), 'saved')!;
      return d.to - d.from;
    };
    expect(width(body(50_000, 50, 0))).toBeLessThan(0.04);
    expect(width(body(50_000, 5_000, 0))).toBeGreaterThan(0.25);
  });

  it('stays on the stage whatever happened, and runs off its near edge', () => {
    for (const [saved, rates] of [
      [40_000, 20_000],
      [-45_000, -4_000],
      [-30_000, 25_000],
      [30_000, -29_000],
      [0.01, -0.01],
    ] as const) {
      const placed = placeDiscs(body(50_000, saved, rates));
      expect(Math.max(...placed.map((d) => d.to))).toBeLessThanOrEqual(1);
      expect(end(placed)).toBeGreaterThan(0.05);
      expect(Math.min(...placed.map((d) => d.from))).toBeLessThan(0);
      for (const d of placed) expect(d.to).toBeGreaterThan(d.from);
    }
  });

  it('is cut where earlier closes were, as far back as the stage shows', () => {
    const placed = placeDiscs(body(50_000, 1_000, 0, [20_000, 48_000, 49_000, 52_000]));
    /* 20 000 is off the stage, 52 000 was above the last close: neither can be a cut. */
    expect(placed.filter((d) => d.id.startsWith('before'))).toHaveLength(3);
  });

  it('starts from nothing without inventing a body', () => {
    const placed = placeDiscs(body(0, 1_000, 0));
    expect(by(placed, 'saved')).toBeDefined();
    expect(placed.some((d) => d.id.startsWith('before'))).toBe(false);
  });

  it('tells nothing while amounts are hidden: not how much, not which way', () => {
    const one = placeDiscs(maskBody(body(50_000, 3_000, -500, [49_000])));
    const other = placeDiscs(maskBody(body(900, -300, -5)));
    expect(one).toEqual(other);
  });
});
