import { readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import AmountLockup from '../src/components/amount-lockup/AmountLockup.vue';
import {
  contrast,
  eightBit,
  formPlacements,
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
 * Money that comes in is green and money that goes out is red, on every screen
 * (docs/design/direction.md, «Цвет»). There can be twenty expenses in a row, so
 * the red has two jobs at once: be read as text, and stay quieter than the red
 * of a mistake. The colour is the one `AmountLockup` renders, measured as the
 * pixel it paints.
 */
const toneOf = (variant: 'in' | 'out') => {
  const classes = mount(AmountLockup, { props: { amount: '100', code: 'USD', variant } }).classes();
  const tone = classes.map((c) => c.match(/^text-(inflow|outflow)$/)?.[1]).find(Boolean);
  if (!tone) throw new Error(`money ${variant} renders no tone: ${classes.join(' ')}`);
  return tone;
};
const of = (theme: Theme, name: string): Oklch => {
  const layer = tint(theme, name);
  if (!layer) throw new Error(`${name} is not a colour in index.css`);
  return layer[0];
};
const pixel = (colour: Oklch) => eightBit(srgb(colour));

/** How far apart two colours look, in oklab. A step the eye notices is about 0.02. */
const apart = (a: Oklch, b: Oklch) => {
  const lab = ([l, c, h]: Oklch) => {
    const angle = (h * Math.PI) / 180;
    return [l, c * Math.cos(angle), c * Math.sin(angle)] as const;
  };
  const [p, q] = [lab(a), lab(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
};

const ways = ['in', 'out'] as const;

describe('the colour of money that moves', () => {
  it.each(ways.flatMap((way) => formPlacements.map((place) => [way, ...place] as const)))(
    'money %s clears AA as painted, in %s, on the %s',
    (way, theme, surface) => {
      const ratio = contrast(pixel(of(theme, toneOf(way))), paint(surfaces(theme)[surface]));
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    },
  );

  /* A row under the pointer or the finger is the sunken surface, in part or in full. */
  it.each(ways.flatMap((way) => themes.map((theme) => [way, theme] as const)))(
    'money %s clears AA on a pressed row, in %s',
    (way, theme) => {
      const row = paint([[token(`mm-${theme}-surface-sunken`), 1]]);
      expect(contrast(pixel(of(theme, toneOf(way))), row)).toBeGreaterThanOrEqual(4.5);
    },
  );

  it.each(themes)('an expense is not the red of an error, nor of a loss, in %s', (theme) => {
    const outflow = of(theme, toneOf('out'));
    for (const louder of ['destructive', 'negative']) {
      expect(apart(outflow, of(theme, louder)), louder).toBeGreaterThanOrEqual(0.04);
    }
    /* Quieter, not only different: less colour than a loss, less contrast than an error. */
    expect(outflow[1]).toBeLessThan(of(theme, 'negative')[1]);
    const card = paint(surfaces(theme).card);
    expect(contrast(pixel(outflow), card)).toBeLessThan(
      contrast(pixel(of(theme, 'destructive')), card),
    );
  });
});

/**
 * No component writes a colour of its own: a value that is not a token has no
 * dark counterpart and is measured by nobody. The one exception is the relief,
 * a picture that is lit rather than themed.
 */
describe('raw colours', () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
  const RAW =
    /\b(?:text|bg|border|fill|stroke|ring|outline|from|via|to)-(?:\[(?:#|oklch|rgb|hsl)|(?:red|rose|pink|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|slate|gray|zinc|neutral|stone)-\d{2,3}\b)|(?:color|fill|stroke|background):\s*(?:#[0-9a-f]{3,8}\b|(?:oklch|rgba?|hsla?)\(\s*\d)/i;
  const files = ['packages/ui/src', 'apps/web/src'].flatMap((dir) =>
    readdirSync(resolve(root, dir), { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.vue') && !file.includes('shared/relief/'))
      .map((file) => `${dir}/${file}`),
  );

  it('are caught by the pattern', () => {
    for (const raw of ['text-red-500', 'bg-[#fff]', 'color: #ae434c', 'fill: oklch(0.5 0.1 20)'])
      expect(raw).toMatch(RAW);
    for (const fine of ['text-outflow', 'bg-surface-sunken/60', 'color: var(--mm-ink)'])
      expect(fine).not.toMatch(RAW);
  });

  it('are in no component', () => {
    expect(files.length).toBeGreaterThan(100);
    const found = files.filter((file) => RAW.test(readSource(`../../${file}`)));
    expect(found).toEqual([]);
  });
});

describe('a day of the calendar with money on it', () => {
  it.each(ways.flatMap((way) => themes.map((theme) => [way, theme] as const)))(
    'money %s: the date and the picture are read on the cell, and the cell is seen, in %s',
    (way, theme) => {
      const name = way === 'in' ? 'inflow-cell' : 'outflow-cell';
      const cell = of(theme, name);
      expect(contrast(pixel(of(theme, 'ink')), pixel(cell))).toBeGreaterThanOrEqual(7);
      expect(contrast(pixel(of(theme, `${name}-fg`)), pixel(cell))).toBeGreaterThanOrEqual(4.5);
      expect(apart(cell, surfaces(theme).card[0]![0])).toBeGreaterThan(0.08);
    },
  );

  it.each(themes)('coming and going are two colours, in %s', (theme) => {
    expect(apart(of(theme, 'inflow-cell'), of(theme, 'outflow-cell'))).toBeGreaterThan(0.08);
  });
});
