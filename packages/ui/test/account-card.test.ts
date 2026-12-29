import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import AccountCard from '../src/components/account-card/AccountCard.vue';

import { currencyHue, CURRENCY_TINT_ORDER } from '../src/components/account-card/currency-tint';
import type { AccountCardItem } from '../src/components/account-card/types';
import * as ui from '../src/index';

const account = (over: Partial<AccountCardItem> = {}): AccountCardItem => {
  const id = over.id ?? 'a1';
  return {
    id,
    bankFill: ui.GRAPHITE,
    name: 'Tinkoff',
    href: `/accounts/${id}`,
    amount: '1200.00',
    code: 'USD',
    kind: 'fiat',
    ...over,
  };
};

describe('currencyHue', () => {
  it('answers with the same hue for the same currency, every time', () => {
    expect(currencyHue('USD')).toBe(currencyHue('USD'));
    expect(currencyHue('usd')).toBe(currencyHue('USD'));
  });

  it('gives every currency the app ships a hue of its own, far from its neighbours', () => {
    const sorted = CURRENCY_TINT_ORDER.map(currencyHue).sort((a, b) => a - b);
    expect(new Set(sorted).size).toBe(sorted.length);
    const gaps = sorted.map((hue, i) =>
      i === 0 ? 360 + sorted.at(-1)! - hue : hue - sorted[i - 1]!,
    );
    expect(Math.min(...gaps)).toBeGreaterThan(10);
  });

  /*
   * Hues are handed out by position, so the order is the data. Pinned here
   * because a reorder is not a refactor: it recolours every card after it.
   */
  it('hands hues out in the order the app seeds its currencies', () => {
    expect(CURRENCY_TINT_ORDER).toEqual([
      'USD',
      'EUR',
      'RUB',
      'KZT',
      'UZS',
      'IDR',
      'EGP',
      'GEL',
      'KGS',
      'BTC',
      'ETH',
      'USDT',
      'XRP',
      'SOL',
      'DOGE',
      'PEPE',
      'AVAX',
      'ATOM',
      'TRX',
    ]);
  });

  it('still answers for a currency it has never heard of', () => {
    const hue = currencyHue('ZZZ');
    expect(hue).toBeGreaterThanOrEqual(0);
    expect(hue).toBeLessThan(360);
    expect(currencyHue('ZZZ')).toBe(hue);
  });
});

describe('AccountCard', () => {
  it('has the proportions of a real card', () => {
    /*
     * And a ceiling on how wide it may get, so a wide page cannot inflate it —
     * from `sm` up only. A phone gives the card its whole column: on the widest
     * handsets a fixed ceiling stopped the card short of the controls beneath
     * it, which reads as a misaligned card rather than a life-size one.
     */
    const classes = mount(AccountCard, { props: { account: account() } }).classes();
    expect(classes).toContain('sm:max-w-[22rem]');
    expect(classes).not.toContain('max-w-[22rem]');
  });

  it('shows the name, the balance through the lockup and the currency mark', () => {
    const w = mount(AccountCard, { props: { account: account() } });
    expect(w.text()).toContain('Tinkoff');
    expect(w.get('[data-slot="amount-lockup"]').text()).toContain('1,200');
    expect(w.find('[role="img"]').attributes('aria-label')).toBe('USD');
    w.unmount();
  });

  it('pins a card that is kept on the home screen, and only announces it once', () => {
    const plain = mount(AccountCard, { props: { account: account() } });
    expect(plain.find('[data-slot="account-card-pinned"]').exists()).toBe(false);
    plain.unmount();

    const w = mount(AccountCard, {
      props: { account: account({ pinned: true, pinnedLabel: 'On Home' }) },
    });
    const pin = w.get('[data-slot="account-card-pinned"]');
    expect(pin.attributes('aria-label')).toBe('On Home');
    // The name stays the name: the pin is furniture, not part of the label.
    expect(w.text()).toBe('Tinkoff$1,200.00$1,200.00');
    w.unmount();
  });

  /*
   * The card is where the country first has to survive the trip: it is handed
   * an account, not an icon, so the mark can only be Portuguese if the card
   * passes the country down.
   */
  it('marks the card with the country the account is held in', async () => {
    const pt = mount(AccountCard, { props: { account: account({ code: 'EUR', country: 'PT' }) } });
    const eu = mount(AccountCard, { props: { account: account({ code: 'EUR' }) } });
    const mark = (w: typeof pt) => w.find('svg').element.innerHTML.replace(/SVG[A-Za-z0-9]+/g, '');
    await ui.loadCountryFlags();
    await nextTick();

    expect(mark(pt)).not.toBe(mark(eu));
    pt.unmount();
    eu.unmount();
  });

  it('takes its fill from the bank in every currency', () => {
    for (const code of ['USD', 'EUR']) {
      const card = mount(AccountCard, { props: { account: account({ code }) } });
      expect(card.attributes('style')).toContain('--mm-card-hue: 265');
    }
  });
  it('marks an account held in something other than the base currency', () => {
    const foreign = mount(AccountCard, { props: { account: account(), baseCode: 'RUB' } });
    const home = mount(AccountCard, {
      props: { account: account({ code: 'RUB' }), baseCode: 'RUB' },
    });
    expect(foreign.get('[data-slot="account-card-foreign"]').text()).toBe('USD');
    expect(foreign.attributes('data-foreign')).toBe('true');
    expect(home.find('[data-slot="account-card-foreign"]').exists()).toBe(false);
    expect(home.attributes('data-foreign')).toBeUndefined();
    foreign.unmount();
    home.unmount();
  });

  it('is a link to the account, with a target a thumb can hit', () => {
    const w = mount(AccountCard, { props: { account: account() } });
    const card = w.get('[data-slot="account-card"]');
    expect(card.element.tagName).toBe('A');
    expect(card.attributes('href')).toBe('/accounts/a1');
    /* Its size comes from its proportions now, not from a minimum height. */
    expect(card.classes()).toContain('aspect-[1.73/1]');
    w.unmount();
  });

  /*
   * A routed screen swaps `as` for its router link, which wants `to`, not
   * `href` — a card that quietly led nowhere would look completely fine.
   */
  it('hands the destination to whatever it renders as', () => {
    const RouterLinkStub = { props: ['to'], template: '<a :data-to="to"><slot /></a>' };
    const w = mount(AccountCard, { props: { account: account(), as: RouterLinkStub } });
    expect(w.get('[data-slot="account-card"]').attributes('data-to')).toBe('/accounts/a1');
    w.unmount();
  });
});

describe('the public surface', () => {
  it('exports the card, the tint', () => {
    expect(ui.AccountCard).toBeTruthy();
    expect(ui.currencyHue('USD')).toBe(currencyHue('USD'));
  });
});
