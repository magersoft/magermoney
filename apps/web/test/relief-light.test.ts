import { describe, expect, it } from 'vitest';
import { castShade, lampAt, UNSHADED } from '@/shared/relief/engine/light';

/** Months 10 px wide, side by side from zero. */
const slots = (n: number) => Array.from({ length: n }, (_, i) => ({ x: i * 10 + 5, half: 5 }));
const shade = (heights: number[], lamp: { x: number; y: number }) => {
  const out = new Float32Array(heights.length * 2);
  castShade(slots(heights.length), heights, lamp, out);
  return (month: number) => ({ left: out[month * 2]!, right: out[month * 2 + 1]! });
};

describe('the light on the relief', () => {
  it('puts a low month behind a high one in the shade, and less the further it stands', () => {
    const at = shade([100, 40, 40, 40], { x: -100, y: 140 });

    // The ray over the far corner of the first month, (10, 100), falls 4 px in 11.
    expect(at(1).left).toBeCloseTo(100);
    expect(at(1).right).toBeCloseTo(100 - 40 / 11, 1);
    expect(at(3).right).toBeLessThan(at(1).right);
    expect(at(3).right).toBeGreaterThan(40);
  });

  it('lets a month that is higher than everything before it into the light', () => {
    const at = shade([40, 60, 100], { x: -100, y: 140 });
    expect(at(0).left).toBe(UNSHADED);
    expect(at(1).left).toBeLessThan(60);
    expect(at(2).left).toBeLessThan(100);
  });

  it('falls away from the lamp on both sides of it', () => {
    const at = shade([30, 80, 30, 80, 30], { x: 25, y: 120 });

    expect(at(2)).toEqual({ left: UNSHADED, right: UNSHADED });
    expect(at(4).left).toBeCloseTo(80);
    expect(at(4).left).toBeGreaterThan(at(4).right);
    expect(at(0).right).toBeCloseTo(80);
    expect(at(0).right).toBeGreaterThan(at(0).left);
  });

  it('tells nothing of months that are all alike', () => {
    const at = shade([50, 50, 50, 50], { x: -100, y: 140 });
    for (const month of [1, 2, 3]) expect(at(month).left).toBeLessThanOrEqual(50.01);
  });

  it('comes low from the left at rest, and stands over the month being read', () => {
    const box = { from: 16, to: 336 };
    const rest = lampAt(null, 170, box);
    expect(rest.x).toBeLessThan(0);
    expect(rest.y).toBeLessThan(170 * 1.3);
    expect(lampAt(120, 170, box).x).toBe(120);
    expect(lampAt(120, 170, box).y).toBeGreaterThan(170);
  });
});
