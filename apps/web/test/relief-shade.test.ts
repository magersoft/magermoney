import { describe, expect, it } from 'vitest';
import { CURRENCY_FILLS } from '@magermoney/ui';
import { REST } from '@/shared/relief';
import { capitalTint } from '@/modules/snapshots/ui/use-capital-relief';
import { linearRgb, oklab } from '@/shared/relief/engine/colour';
import { shadeDepth } from '@/shared/relief/engine/shade';

type Rgb = [number, number, number];
/** Every colour a layer can have: the currencies, money known only as a total, and the thin ones together. */
const NAMES = [...Object.keys(CURRENCY_FILLS), REST, null];
const palette = NAMES.map((code) => linearRgb(capitalTint(code)));
const apart = (a: Rgb, b: Rgb) => {
  const [p, q] = [oklab(a), oklab(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
};
const dim = (rgb: Rgb, by: number) => rgb.map((v) => v * by) as Rgb;

describe('a colour in the shade', () => {
  it.each(NAMES.map((code, i) => [code ?? 'the whole', i] as const))(
    'stays nearer to itself than to any other: %s',
    (_, i) => {
      const own = palette[i]!;
      const depth = shadeDepth(own, palette);
      /* On the whole way down, not only at the bottom of it. */
      for (let k = 0; k <= 10; k += 1) {
        const seen = dim(own, 1 - ((1 - depth) * k) / 10);
        const others = palette.filter((_, j) => j !== i).map((other) => apart(seen, other));
        expect(apart(seen, own)).toBeLessThan(Math.min(...others));
      }
    },
  );

  it('is still a shade: the money of a sheet and the common currencies go down by a quarter at least', () => {
    for (const code of [null, 'USD', 'EUR', 'RUB'])
      expect(shadeDepth(linearRgb(capitalTint(code)), palette)).toBeLessThanOrEqual(0.75);
    for (const rgb of palette) expect(shadeDepth(rgb, palette)).toBeLessThan(0.97);
  });

  it('goes no deeper than the shade of the scene, however lonely the colour', () => {
    expect(shadeDepth(palette[0]!, [palette[0]!])).toBeGreaterThanOrEqual(0.6);
  });
});
