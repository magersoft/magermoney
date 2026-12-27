import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import AccountKindMark from '../src/components/account-card/AccountKindMark.vue';
import { ACCOUNT_KIND_HUES } from '../src/components/account-card/kind-mark';
import {
  contrast,
  eightBit,
  paint,
  readSource,
  srgb,
  themes,
  token,
  type Oklch,
} from './support/paint';

const tokens = readSource('src/styles/tokens.css');
const scalar = (name: string) => {
  const match = tokens.match(new RegExp(`--${name}:\\s*([\\d.]+);`));
  if (!match) throw new Error(`--${name} is not declared as a number in tokens.css`);
  return Number(match[1]);
};
const KINDS = Object.entries(ACCOUNT_KIND_HUES) as [keyof typeof ACCOUNT_KIND_HUES, number][];
const apart = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
const ratio = (a: Oklch, b: Oklch) => contrast(eightBit(srgb(a)), eightBit(srgb(b)));

describe('AccountKindMark', () => {
  it('draws every kind with a picture and a hue of its own', () => {
    const drawn = KINDS.map(([kind]) => mount(AccountKindMark, { props: { kind } }));

    expect(new Set(drawn.map((w) => w.get('svg').html())).size).toBe(6);
    expect(drawn.map((w) => w.attributes('style'))).toEqual(
      KINDS.map(([, hue]) => expect.stringContaining(`--mm-kind-hue: ${hue}`)),
    );
  });

  it('is a picture of words that stand beside it, so a reader skips it', () => {
    const w = mount(AccountKindMark, { props: { kind: 'card' } });
    expect(w.attributes('aria-hidden')).toBe('true');
    expect(w.text()).toBe('');
  });

  it('keeps the kinds apart, and out of the colours that already mean something', () => {
    /* Loss, gain and «press this»: the hues of the three roles in tokens.css. */
    const taken = ['negative', 'positive', 'accent'].map((r) => token(`mm-light-${r}`)[2]);
    for (const [kind, hue] of KINDS) {
      for (const role of taken) expect(apart(hue, role), kind).toBeGreaterThanOrEqual(20);
      for (const [other, its] of KINDS)
        if (other !== kind) expect(apart(hue, its), `${kind}, ${other}`).toBeGreaterThanOrEqual(40);
    }
  });

  it.each(themes)('is told from its tile, and stays quieter than an amount, in %s', (theme) => {
    const fill = (hue: number): Oklch => [
      scalar(`mm-${theme}-kind-fill-l`),
      scalar(`mm-${theme}-kind-fill-c`),
      hue,
    ];
    const ink = (hue: number): Oklch => [
      scalar(`mm-${theme}-kind-ink-l`),
      scalar(`mm-${theme}-kind-ink-c`),
      hue,
    ];
    const surface = token(`mm-${theme}-surface`);
    const amount = ratio(token(`mm-${theme}-ink`), surface);
    for (const [kind, hue] of KINDS) {
      expect(ratio(ink(hue), fill(hue)), kind).toBeGreaterThanOrEqual(4.5);
      /* The squint test in numbers: the tile hardly leaves the surface, the digits leap off it. */
      expect(ratio(fill(hue), surface), kind).toBeLessThan(1.6);
      expect(amount / ratio(fill(hue), surface), kind).toBeGreaterThan(8);
    }
  });

  /* The row of the open account lies on the accent's tint, `bg-accent`, over the sheet. */
  it.each(themes)('leaves the words of the open row readable in %s', (theme) => {
    const share = Number(
      readSource('src/styles/index.css').match(
        /--accent: color-mix\(in oklab, var\(--mm-accent\) (\d+)%/,
      )![1],
    );
    const under = paint([
      [token(`mm-${theme}-surface`), 1],
      [token(`mm-${theme}-accent`), share / 100],
    ]);
    for (const words of ['muted', 'ink'])
      expect(
        contrast(eightBit(srgb(token(`mm-${theme}-${words}`))), under),
        words,
      ).toBeGreaterThanOrEqual(4.5);
  });
});
