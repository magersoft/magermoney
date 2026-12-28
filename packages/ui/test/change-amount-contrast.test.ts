import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import AmountLockup from '../src/components/amount-lockup/AmountLockup.vue';
import { contrast, eightBit, formPlacements, paint, srgb, surfaces, tint } from './support/paint';

/**
 * A change is coloured, and it is read where it stands (money that moves has its
 * own colours, `flow-amount-contrast.test.ts`):
 * a day's subtotal on the page canvas, a movement on the card that lists it,
 * the change a new balance makes on the sheet that records it. So the colour
 * is taken from what `AmountLockup` renders — the class it picks for a sign —
 * and measured as the 8-bit pixel on each of those surfaces, in both themes.
 * `tokens-contrast.test.ts` proves the token pairs; this proves the amount.
 */
const toneOf = (amount: string) => {
  const classes = mount(AmountLockup, {
    props: { amount, code: 'RUB', variant: 'change' },
  }).classes();
  const tone = classes
    .map((c) => c.match(/^text-(positive|negative)$/)?.[1])
    .find((t): t is string => t !== undefined);
  if (!tone) throw new Error(`a change of ${amount} renders no tone: ${classes.join(' ')}`);
  return tone;
};

const signs = [
  ['a rise', '12480.50'],
  ['a fall', '-4200'],
] as const;
const cases = signs.flatMap(([what, amount]) =>
  formPlacements.map(([theme, surface]) => [what, amount, theme, surface] as const),
);

describe('a change amount', () => {
  it('colours a rise and a fall differently', () => {
    expect(toneOf('1')).toBe('positive');
    expect(toneOf('-1')).toBe('negative');
  });

  it.each(cases)('%s (%s) clears AA as painted, in %s, on the %s', (_, amount, theme, surface) => {
    const layer = tint(theme, toneOf(amount));
    if (!layer) throw new Error('the tone is not a colour in index.css');
    const text = eightBit(srgb(layer[0]));
    expect(contrast(text, paint(surfaces(theme)[surface]))).toBeGreaterThanOrEqual(4.5);
  });
});
