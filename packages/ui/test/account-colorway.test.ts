import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import AccountCard from '../src/components/account-card/AccountCard.vue';
import AccountColorPicker from '../src/components/account-card/AccountColorPicker.vue';
import { GRAPHITE } from '../src/components/account-card/bank-fills';
import {
  cardFill,
  cardFillStyle,
  fillForHue,
  contrastOn,
  luminance,
  ACCOUNT_COLORWAYS,
  ACCOUNT_COLORWAY_FILLS,
  type AccountColorway,
} from '../src/components/account-card/palette';
import { currencyFill, CURRENCY_FILLS } from '../src/components/account-card/currency-fill';
import { currencyHue, CURRENCY_TINT_ORDER } from '../src/components/account-card/currency-tint';
import type { AccountCardItem } from '../src/components/account-card/types';

const account = (over: Partial<AccountCardItem> = {}): AccountCardItem => ({
  id: 'a1',
  bankFill: GRAPHITE,
  name: 'Tinkoff',
  href: '/accounts/a1',
  amount: '1200.00',
  code: 'USD',
  kind: 'fiat',
  ...over,
});

describe('currencyFill', () => {
  it('has a hand-picked fill for every currency the app ships', () => {
    expect(Object.keys(CURRENCY_FILLS).sort()).toEqual([...CURRENCY_TINT_ORDER].sort());
    expect(currencyFill('usd')).toBe(CURRENCY_FILLS.USD);
  });

  it('takes a currency it has never heard of from the wheel', () => {
    expect(currencyFill('ZZZ')).toEqual(fillForHue(currencyHue('ZZZ')));
  });

  /*
   * A pure red beside a pure green says "loss" and "gain" about two balances.
   * The band is the hue of a change going down and up (`--mm-negative` 25,
   * `--mm-positive` 171) at the strength those are painted in; a garnet or a
   * mint near them is lighter, darker or quieter enough to be a currency.
   */
  it('keeps the three commonest currencies away from the colours of a change', () => {
    const apart = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
    for (const code of ['USD', 'EUR', 'RUB'])
      for (const change of [25, 145, 171])
        expect(apart(currencyFill(code).h, change), `${code} ${change}`).toBeGreaterThan(20);
  });
});

describe('cardFill', () => {
  it('paints an unpainted account in the colour of what it holds', () => {
    expect(cardFill(currencyHue('USD'))).toEqual(fillForHue(currencyHue('USD')));
    expect(cardFill(currencyHue('USD'), null)).toEqual(fillForHue(currencyHue('USD')));
  });

  it('lets a colorway outrank the currency', () => {
    expect(cardFill(currencyHue('USD'), 'teal')).toEqual(ACCOUNT_COLORWAY_FILLS.teal);
    /* Two accounts in different currencies, painted the same, are the same colour. */
    expect(cardFill(currencyHue('RUB'), 'teal')).toEqual(cardFill(currencyHue('USD'), 'teal'));
  });

  /*
   * A card painted in a colour this build has never heard of still has to
   * render: colours are added over time and a stale client is a normal client.
   */
  it('falls back to the currency for a colour it does not know', () => {
    expect(cardFill(currencyHue('USD'), 'ultramarine')).toEqual(fillForHue(currencyHue('USD')));
  });

  /*
   * The whole point of the palette: a card is saturated, and it carries ink
   * that survives on it. Contrast alone would be satisfied by going pale again,
   * so vividness is asserted beside it.
   */
  it('is vivid and legible at once, on every named colour', () => {
    for (const name of ACCOUNT_COLORWAYS) {
      const fill = ACCOUNT_COLORWAY_FILLS[name];
      expect(contrastOn(fill.ink, luminance(fill))).toBeGreaterThanOrEqual(4.5);
      expect(fill.c).toBeGreaterThanOrEqual(0.08);
    }
  });

  /*
   * WCAG compares the ratio itself: 4.49 is under 4.5. A helper that rounds to
   * a tenth first calls it 4.5 and lets it through, and every check built on it
   * passes a fill that fails.
   */
  it('reports contrast unrounded, so 4.49 is not 4.5', () => {
    const background = 1.05 / 4.49 - 0.05;
    expect(contrastOn('light', background)).toBeCloseTo(4.49, 10);
    expect(contrastOn('light', background)).toBeLessThan(4.5);
  });

  /* Deep colours take white; the ones that have no rich dark version take ink. */
  it('gives yellows dark ink and deep colours white', () => {
    expect(ACCOUNT_COLORWAY_FILLS.amber.ink).toBe('dark');
    expect(ACCOUNT_COLORWAY_FILLS.orange.ink).toBe('dark');
    expect(ACCOUNT_COLORWAY_FILLS.red.ink).toBe('light');
    expect(ACCOUNT_COLORWAY_FILLS.blue.ink).toBe('light');
  });

  /* The card hands CSS the fill's coordinates and its ink, nothing resolved. */
  it('hands the card its fill and its ink as custom properties', () => {
    expect(Object.keys(cardFillStyle(currencyHue('USD'), 'red'))).toEqual([
      '--mm-card-l',
      '--mm-card-c',
      '--mm-card-hue',
      '--mm-card-ink',
    ]);
  });
});

describe('AccountCard, as a bank card', () => {
  it('never writes more of a number than the last four digits', () => {
    const card = mount(AccountCard, {
      props: { account: account({ isCard: true, last4: '2340' }) },
    });
    expect(card.text()).not.toMatch(/\d{5}/);
  });

  it('gives an account that is not a payment card where it is held instead', () => {
    const card = mount(AccountCard, {
      props: { account: account({ isCard: false, reference: 'Tinkoff · RU', last4: '2340' }) },
    });
    expect(card.find('[data-slot="account-card-footing"]').text()).toBe('Tinkoff · RU');
    expect(card.find('[data-slot="card-brand"]').exists()).toBe(false);
    expect(card.find('[data-slot="account-card-expires"]').exists()).toBe(false);
  });

  it('carries the picked colour into its fill, and the bank when none was picked', () => {
    const painted = mount(AccountCard, { props: { account: account({ colorway: 'red' }) } });
    const style = painted.attributes('style') ?? '';
    expect(style).toContain(`--mm-card-hue: ${ACCOUNT_COLORWAY_FILLS.red.h}`);
    expect(style).toContain(`--mm-card-c: ${ACCOUNT_COLORWAY_FILLS.red.c}`);
    expect(painted.attributes('data-colorway')).toBe('red');

    const plain = mount(AccountCard, { props: { account: account() } });
    expect(plain.attributes('style')).toContain(`--mm-card-hue: ${GRAPHITE.h}`);
  });
});

describe('AccountColorPicker', () => {
  const labels = Object.fromEntries(ACCOUNT_COLORWAYS.map((c) => [c, `Colour ${c}`]));
  const picker = (colorway: AccountColorway | null = null) =>
    mount(AccountColorPicker, {
      props: {
        account: account(),
        label: 'Card colour',
        colorLabels: labels,
        defaultLabel: 'Bank colour',
        'onUpdate:modelValue': (v: unknown) => picked.push(v as string | null),
        modelValue: colorway,
      },
    });
  let picked: (string | null)[] = [];
  const swipe = async (wrapper: ReturnType<typeof picker>, by: number) => {
    const surface = wrapper.find('[data-testid="colorway-swipe"]');
    await surface.trigger('pointerdown', { clientX: 200, pointerId: 1 });
    await surface.trigger('pointermove', { clientX: 200 + by, pointerId: 1 });
    await surface.trigger('pointerup', { pointerId: 1 });
  };

  it('deals the next colour when the card is swiped, and the previous one back', async () => {
    picked = [];
    await swipe(picker(), -120);
    expect(picked).toEqual([ACCOUNT_COLORWAYS[0]]);

    picked = [];
    await swipe(picker(), 120);
    /* The deck wraps: back from the account's own colour is the last paint. */
    expect(picked).toEqual([ACCOUNT_COLORWAYS.at(-1)]);
  });

  it('ignores a drag too short to be a swipe, so a tap never repaints a card', async () => {
    picked = [];
    await swipe(picker(), -8);
    expect(picked).toEqual([]);
  });

  it('offers every colour as one choice out of many, named and with its state', async () => {
    const wrapper = picker('teal');
    const group = wrapper.find('[role="radiogroup"]');
    expect(group.attributes('aria-label')).toBe('Card colour');
    const dots = group.findAll('[role="radio"]');
    expect(dots).toHaveLength(ACCOUNT_COLORWAYS.length + 1);
    const teal = wrapper.find('[data-testid="colorway-teal"]');
    expect(teal.attributes('aria-checked')).toBe('true');
    /* One tab stop for the whole set, on the colour that is on. */
    expect(teal.attributes('tabindex')).toBe('0');
    expect(wrapper.find('[data-testid="colorway-pink"]').attributes('tabindex')).toBe('-1');
    expect(teal.attributes('aria-label')).toBe('Colour teal');
    expect(wrapper.find('[data-testid="colorway-default"]').attributes('aria-label')).toBe(
      'Bank colour',
    );

    picked = [];
    await wrapper.find('[data-testid="colorway-pink"]').trigger('click');
    expect(picked).toEqual(['pink']);
  });

  it('paints the preview in the colour being tried, not the one that is saved', () => {
    const wrapper = picker('violet');
    expect(wrapper.find('[data-testid="colorway-preview"]').attributes('data-colorway')).toBe(
      'violet',
    );
  });

  /*
   * The colour still changes under reduced motion — that is the point of the
   * gesture. What goes is the spring back, which is the only part that was
   * animation rather than the finger's own movement.
   */
  it('keeps the card still under reduced motion instead of springing it back', () => {
    const preview = picker().find('[data-testid="colorway-preview"]');
    expect(preview.classes()).toContain('motion-reduce:transition-none');
    /* Nothing is offset at rest, so there is no transform to reduce either. */
    expect(preview.attributes('style') ?? '').not.toContain('translateX');
  });

  /* The gesture is a shortcut; the arrows are the way through without one. */
  it('steps through the deck with the arrow keys', async () => {
    picked = [];
    const wrapper = picker();
    await wrapper
      .find('[data-testid="colorway-default"]')
      .trigger('keydown', { key: 'ArrowRight' });
    expect(picked).toEqual([ACCOUNT_COLORWAYS[0]]);
  });
});
