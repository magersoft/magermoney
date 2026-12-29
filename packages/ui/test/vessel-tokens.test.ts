import { describe, expect, it } from 'vitest';
import {
  contrast,
  eightBit,
  paint,
  readSource,
  srgb,
  surfaces,
  themes,
  tint,
  token,
  type Oklch,
  type Theme,
} from './support/paint';

/**
 * The colours of the vessel on Home (docs/design/direction.md, «Сосуд»). A
 * liquid is the same in both themes; what is read, the pill, the dates and the
 * lines beside the glass, is measured as the pixel it paints.
 */
const pixel = (colour: Oklch) => eightBit(srgb(colour));
const of = (theme: Theme, name: string): Oklch => {
  const layer = tint(theme, name);
  if (!layer) throw new Error(`${name} is not a colour in index.css`);
  return layer[0];
};
const apart = (a: Oklch, b: Oklch) => {
  const lab = ([l, c, h]: Oklch) => {
    const angle = (h * Math.PI) / 180;
    return [l, c * Math.cos(angle), c * Math.sin(angle)] as const;
  };
  const [p, q] = [lab(a), lab(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
};
const states = ['ok', 'near', 'over', 'plan'] as const;

describe('the vessel', () => {
  it.each(states)('writes the state %s on its pill at AA', (state) => {
    const ink = state === 'over' ? 'mm-state-over-fg' : 'mm-state-fg';
    expect(contrast(pixel(token(ink)), pixel(token(`mm-state-${state}`)))).toBeGreaterThanOrEqual(
      4.5,
    );
  });

  it.each(themes)(
    'sets «exceeded» apart from money that went and from an error, in %s',
    (theme) => {
      const over = of(theme, 'over');
      for (const other of ['outflow', 'negative', 'destructive'])
        expect(apart(over, of(theme, other)), other).toBeGreaterThanOrEqual(0.06);
      for (const surface of ['canvas', 'card'] as const)
        expect(
          contrast(pixel(over), paint(surfaces(theme)[surface])),
          surface,
        ).toBeGreaterThanOrEqual(3);
    },
  );

  it('gives every liquid a colour that is neither another nor the charges under it', () => {
    const names = [...states.map((s) => `water-${s}`), 'charges'];
    for (const [i, a] of names.entries())
      for (const b of names.slice(i + 1))
        expect(apart(token(`mm-${a}`), token(`mm-${b}`)), `${a} / ${b}`).toBeGreaterThanOrEqual(
          0.08,
        );
  });

  it.each(themes)('draws the glass at 3:1, in %s', (theme) => {
    expect(
      contrast(pixel(of(theme, 'glass-line')), paint(surfaces(theme).card)),
    ).toBeGreaterThanOrEqual(3);
  });

  /* A day with money in it is a tint of what the money does, with ink on it and a picture. */
  it.each(
    themes.flatMap((theme) => (['inflow', 'outflow'] as const).map((way) => [way, theme] as const)),
  )('keeps the date and the picture on a day with %s, in %s', (way, theme) => {
    const day = paint([...surfaces(theme).card, [of(theme, way), 0.16]]);
    expect(contrast(pixel(of(theme, 'ink')), day)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(pixel(of(theme, way)), day)).toBeGreaterThanOrEqual(3);
  });

  it('hands the scene and the drawing the same values', () => {
    const css = readSource('src/styles/index.css');
    for (const name of [
      'water-ok',
      'water-near',
      'water-over',
      'water-plan',
      'water-none',
      'charges',
    ])
      expect(css).toContain(`--color-${name}: var(--mm-${name});`);
  });
});
