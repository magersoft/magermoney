import { describe, expect, it } from 'vitest';
import { FIGURE, levelY, placeLabels } from '../src/modules/dashboard/ui/vessel-geometry.js';

describe('the labels beside the vessel', () => {
  it('stand by what they point at while there is room', () => {
    const [plan, charges] = placeLabels(
      [
        { at: 1, lines: 1 },
        { at: 0.2, lines: 2 },
      ],
      16,
    );
    expect(plan!.middle).toBe(levelY(1));
    expect(charges!.middle).toBe(levelY(0.2));
  });

  it('never lie on each other or leave the figure, whatever the levels, up to 20 px letters', () => {
    const steps = [0, 0.01, 0.1, 0.25, 0.4, 0.5, 0.75, 0.9, 0.99, 1];
    for (const rem of [14, 16, 18, 20])
      for (const today of steps)
        for (const a of steps)
          for (const b of steps)
            for (const c of steps) {
              const labels = [
                { at: 1, lines: 1 as const },
                { at: today, lines: 1 as const },
                ...[a, b, c].map((at) => ({ at, lines: 2 as const })),
              ].sort((x, y) => y.at - x.at);
              const tops = placeLabels(labels, rem).map((p) => p.top);
              const ends = tops.map((top, i) => top + labels[i]!.lines * 1.25 * rem);
              const gaps = tops.slice(1).map((top, i) => top - ends[i]!);
              const fits = tops[0]! >= 0 && ends.at(-1)! <= FIGURE.height + 1e-9;
              if (!fits || Math.min(...gaps) < 6 - 1e-9)
                throw new Error(JSON.stringify({ rem, today, a, b, c, tops }));
            }
  });
  it('stand closer with six names, and over the top of the figure rather than on each other', () => {
    const six = ([1, 2, 2, 2, 2, 2] as const).map((lines, i) => ({ at: 1 - i / 6, lines }));
    for (const rem of [14, 16, 18, 20, 24]) {
      const tops = placeLabels(six, rem).map((p) => p.top);
      const ends = tops.map((top, i) => top + six[i]!.lines * 1.25 * rem);
      expect(ends.at(-1)!, `${rem}`).toBeLessThanOrEqual(FIGURE.height + 1e-9);
      for (const [i, top] of tops.slice(1).entries())
        expect(top - ends[i]!, `${rem}`).toBeGreaterThanOrEqual(2 - 1e-9);
      if (rem <= 16) expect(tops[0]).toBeGreaterThanOrEqual(0);
    }
  });
});
