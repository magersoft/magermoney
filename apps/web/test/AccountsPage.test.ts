import { amountsSwitch, page, stillClock } from './fixtures/hidden-amounts';
import { leaks } from '@magermoney/ui/test/leaks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { h } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin, onlineManager } from '@tanstack/vue-query';
import { createI18n } from 'vue-i18n';
import { createRouter, createMemoryHistory } from 'vue-router';
import ru from '../src/locales/ru.json';
import { ruPlural } from '../src/app/i18n.js';
import { defaultQueryOptions } from '../src/app/query.js';
import { API_KEY } from '../src/shared/api/use-api.js';
import {
  resetDisplayCurrency,
  useDisplayCurrency,
} from '../src/modules/rates/application/use-display-currency.js';
import AccountsPage from '../src/modules/accounts/ui/AccountsPage.vue';
import AppShell from '../src/shared/layout/AppShell.vue';

const toast = vi.fn();
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast }) };
});

/** An account in the list, whichever provider it stands under. */
const ROW = 'a[data-testid^="account-row-"]';

/** Every path the mounted page asked for, in order, across the whole mount. */
const paths: string[] = [];

/* A real uuid: with `'u'` the contract refused `/me`, and every test here ran with the profile failed. */
const profile = {
  id: '99999999-9999-4999-8999-999999999999',
  displayName: null,
  locale: 'ru',
  defaultCurrency: 'USD',
  reportingCurrencies: ['USD', 'EUR'],
  onboardingCompletedAt: null,
  avatarEmoji: null,
  avatarColor: null,
};
const currencies = [
  {
    code: 'USD',
    kind: 'fiat',
    scale: 2,
    symbol: null,
    nameRu: null,
    nameEn: null,
    icon: null,
    rateSource: 'open-er-api',
  },
  {
    code: 'EUR',
    kind: 'fiat',
    scale: 2,
    symbol: null,
    nameRu: null,
    nameEn: null,
    icon: null,
    rateSource: 'open-er-api',
  },
  {
    code: 'RUB',
    kind: 'fiat',
    scale: 2,
    symbol: null,
    nameRu: null,
    nameEn: null,
    icon: null,
    rateSource: 'open-er-api',
  },
];
const rates = [
  { base: 'EUR', quote: 'USD', value: '1.16', date: '2026-09-11', source: 'api' },
  { base: 'RUB', quote: 'USD', value: '0.0125', date: '2026-09-11', source: 'api' },
];
const acc = (id: string, over: object) => ({
  id,
  name: id,
  bank: 'Bank',
  country: 'RU',
  currency: 'USD',
  kind: 'cash',
  cardType: null,
  isSpending: false,
  isPinned: false,
  cardLast4: null,
  cardNetwork: null,
  cardTier: null,
  cardExpires: null,
  colorway: null,
  note: null,
  sortOrder: 0,
  archivedAt: null,
  goalId: null,
  balance: '100',
  balanceRecordedAt: null,
  ...over,
});
const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

const USD_ID = '11111111-1111-4111-8111-111111111111';
const EUR_ID = '22222222-2222-4222-8222-222222222222';
const ARCHIVED_ID = '33333333-3333-4333-8333-333333333333';
const RUB_ID = '44444444-4444-4444-8444-444444444444';
const CARD_ID = '55555555-5555-4555-8555-555555555555';

/** Requests that never reach the API, the way `fetch` rejects with no connection. */
let unreachable: (path: string) => boolean = () => false;
/** The path the fake API answers with a 500; a test clears it to let the retry succeed. */
let failing: string | undefined;
/** The connected currencies the fake API answers with; a test empties it to leave the rates unusable. */
let connected: unknown[] = currencies;
/** The rates the fake API answers with. */
let known: unknown[] = rates;
/** Replaces the default client: the app's own `offlineFirst` defaults, for the tests that go offline. */
let client: QueryClient | undefined;

/**
 * The app's own query defaults — `offlineFirst`, one retry — which is what
 * makes a request with nothing cached pause offline instead of failing. Only
 * the back-off is cut, so a test does not wait a real second for the pause.
 */
const appClient = () =>
  new QueryClient({
    defaultOptions: {
      ...defaultQueryOptions,
      queries: { ...defaultQueryOptions.queries, retryDelay: 0 },
    },
  });

/** Lets a pause or a resumed retry play out: each one is a timer, not a promise. */
async function settle() {
  for (let i = 0; i < 10; i++) {
    await flushPromises();
    await new Promise((r) => setTimeout(r, 0));
  }
}

function mountPage(accounts: unknown[], inShell = false, refreshStatus = 200) {
  resetDisplayCurrency();
  const fetch = vi.fn(async (path: string) => {
    paths.push(path);
    if (unreachable(path)) throw new TypeError('Failed to fetch');
    if (failing && path.startsWith(failing)) return new Response('boom', { status: 500 });
    if (path === '/me') return json(profile);
    if (path === '/me/currencies') return json(connected);
    if (path === '/rates/refresh')
      return refreshStatus === 200
        ? json({ stored: 2, refreshed: true, refreshedAt: '2026-09-20T09:00:00.000Z' })
        : new Response(JSON.stringify({ code: 'PROVIDER_FAILED', message: 'boom' }), {
            status: 502,
            headers: { 'content-type': 'application/json' },
          });
    if (path.startsWith('/rates')) return json(known);
    return json(accounts);
  });
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: AccountsPage },
      { path: '/accounts', component: AccountsPage },
      { path: '/accounts/new', component: { template: '<div />' } },
      { path: '/accounts/:id', component: { template: '<div />' } },
    ],
  });
  return mount(inShell ? AppShell : AccountsPage, {
    attachTo: document.body,
    ...(inShell ? { slots: { default: () => h(AccountsPage) } } : {}),
    global: {
      plugins: [
        [
          VueQueryPlugin,
          {
            queryClient:
              client ?? new QueryClient({ defaultOptions: { queries: { retry: false } } }),
          },
        ],
        createI18n({
          legacy: false,
          locale: 'ru',
          pluralRules: { ru: ruPlural },
          messages: { ru },
        }),
        router,
      ],
      provide: { [API_KEY as unknown as string]: { fetch } },
      stubs: { Motion: { template: '<div><slot /></div>' } },
    },
  });
}

describe('AccountsPage', () => {
  /* Sheets and lists render into portals, which jsdom keeps after an unmount. */
  afterEach(() => {
    document.body.innerHTML = '';
    onlineManager.setOnline(true);
    unreachable = () => false;
    failing = undefined;
    connected = currencies;
    known = rates;
    client = undefined;
  });

  /* The gesture has no keyboard, so the test drives what the gesture drives. */
  const pull = async (w: ReturnType<typeof mountPage>) => {
    const { PullToRefresh } = await import('@magermoney/ui');
    await (
      w.findComponent(PullToRefresh).vm as unknown as { refresh: () => Promise<void> }
    ).refresh();
    await flushPromises();
  };

  /* The list's action is the bar's, so it only exists with the bar around it. */
  it('offers the new account from the top bar', async () => {
    const w = mountPage([acc(USD_ID, {})], true);
    await flushPromises();

    const add = w.get('[data-testid="accounts-add-action"]');
    expect(add.attributes('aria-label')).toBe(ru.accounts.add);
    await add.trigger('click');
    await flushPromises();
    expect(w.vm.$router.currentRoute.value.path).toBe('/accounts/new');
  });

  it('keeps all wallet digits on the row in the list', async () => {
    connected = [
      ...currencies,
      { ...currencies[0], code: 'BTC', kind: 'crypto', scale: 8, rateSource: 'coingecko' },
    ];
    const w = mountPage([acc(USD_ID, { currency: 'BTC', balance: '0.18450001' })]);
    await flushPromises();
    expect(w.get(`${ROW} [data-slot="amount-fraction"]`).text()).toBe(',18450001');
    w.unmount();
  });

  it('shows the total with its rate footnote and one row per active account', async () => {
    const w = mountPage([
      acc(USD_ID, { isSpending: true }),
      acc(EUR_ID, { currency: 'EUR', bank: 'Other' }),
      acc(ARCHIVED_ID, { archivedAt: '2026-01-01T00:00:00.000Z' }),
    ]);
    await flushPromises();

    expect(w.get('[data-testid="capital-total"]').text()).toContain('216');
    expect(w.get('[data-testid="accounts-rate-note"]').text()).toContain('11 сентября');
    expect(w.findAll(ROW)).toHaveLength(2);
    expect(w.get('[data-testid="accounts-count"]').text()).toContain('2');
  });

  describe('the day of the rates', () => {
    const day = '2026-09-12';
    beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${day}T10:00:00Z`) }));
    afterEach(() => vi.useRealTimers());
    const note = async (accounts: unknown[]) => {
      const w = mountPage(accounts);
      await flushPromises();
      return w.get('[data-testid="accounts-rate-note"]');
    };

    it('is that of the oldest rate the amounts on the screen rest on, and an old one is said to be old', async () => {
      known = [
        { ...rates[1]!, date: '2026-09-12' },
        { ...rates[0]!, date: '2026-09-01' },
      ];
      const euro = await note([acc(USD_ID, {}), acc(EUR_ID, { currency: 'EUR' })]);
      expect(euro.text()).toContain('Курс устарел: он от 1 сентября');
      expect(euro.attributes('data-stale')).toBe('true');
      expect(euro.attributes('href')).toBe('/settings/rates');
    });

    it('is not aged by a currency nobody holds', async () => {
      known = [
        { ...rates[0]!, date: '2026-09-01' },
        { ...rates[1]!, date: '2026-09-12' },
      ];
      const roubles = await note([acc(USD_ID, {}), acc(RUB_ID, { currency: 'RUB' })]);
      expect(roubles.text()).toContain('12 сентября');
      expect(roubles.attributes('data-stale')).toBeUndefined();
    });

    it('is not aged by an archived account until the archive is open', async () => {
      known = [
        { ...rates[1]!, date: '2026-09-12' },
        { ...rates[0]!, date: '2026-09-01' },
      ];
      const w = mountPage([
        acc(RUB_ID, { currency: 'RUB' }),
        acc(ARCHIVED_ID, { currency: 'EUR', archivedAt: '2026-01-01T00:00:00.000Z' }),
      ]);
      await flushPromises();
      expect(w.get('[data-testid="accounts-rate-note"]').text()).toContain('12 сентября');
      await w.get('[aria-controls="archived-accounts"]').trigger('click');
      expect(w.get('[data-testid="accounts-rate-note"]').text()).toContain('1 сентября');
    });
  });

  it('marks the accounts that are on the home screen', async () => {
    const w = mountPage([acc(USD_ID, { isPinned: true }), acc(EUR_ID, { currency: 'EUR' })]);
    await flushPromises();

    const marks = w.findAll('[data-slot="account-pinned"]');
    expect(marks).toHaveLength(1);
    expect(marks[0]!.text()).toBe(ru.accounts.pinned);
    expect(w.findAll(ROW)[0]!.text()).toContain(USD_ID);
  });

  it('rows lead to their account, in the tab order of the list', async () => {
    const w = mountPage([acc(USD_ID, {}), acc(EUR_ID, { currency: 'EUR' })]);
    await flushPromises();

    const cards = w.findAll(ROW);
    expect(cards.map((c) => c.attributes('href'))).toEqual([
      `/accounts/${USD_ID}`,
      `/accounts/${EUR_ID}`,
    ]);
    expect(w.findAll('[tabindex]:not([tabindex="-1"])')).toHaveLength(0);
  });

  describe('by provider', () => {
    const headings = (w: ReturnType<typeof mountPage>) =>
      w.findAll('[data-testid="account-provider"] h2').map((h2) => h2.text());
    const row = (w: ReturnType<typeof mountPage>, id: string) =>
      w.get(`[data-testid="account-row-${id}"]`);
    const converted = (w: ReturnType<typeof mountPage>, id: string) =>
      row(w, id).find('[data-testid="account-row-converted"]');
    const plain = (text: string) => text.replace(/\s/g, ' ');

    it('gathers the accounts of one bank under its name', async () => {
      const w = mountPage([
        acc(USD_ID, { bank: 'Alpha', sortOrder: 0 }),
        acc(EUR_ID, { bank: 'Beta', sortOrder: 1 }),
        acc(RUB_ID, { bank: 'Alpha', sortOrder: 2 }),
      ]);
      await flushPromises();

      expect(headings(w).map(plain)).toEqual(['Alpha 67 %', 'Beta 33 %']);
      expect(cardHrefs(w)).toEqual([USD_ID, RUB_ID, EUR_ID].map((id) => `/accounts/${id}`));
      const alpha = w.findAll('[data-testid="account-provider"]')[0]!;
      expect(plain(alpha.get('[data-testid="account-provider-total"]').text())).toContain('200,00');
    });

    it('keeps the bank ink for the heading and segment', async () => {
      const w = mountPage([
        acc(USD_ID, { bank: 'A', kind: 'bank_account', colorway: 'red' }),
        acc(EUR_ID, { bank: 'B', kind: 'bank_account' }),
        acc(RUB_ID, { bank: 'C', kind: 'bank_account', balance: '-5' }),
      ]);
      await flushPromises();
      expect(row(w, USD_ID).get('[data-slot=account-kind-mark]').attributes('style')).toContain(
        '--mm-card-hue: 29;',
      );
      for (const selector of ['[role=slider] > span', '[data-testid=account-provider] h2 > span'])
        expect(w.get(selector).attributes('style')).toContain('--mm-card-hue: 242;');
    });

    it('names the bank whose debt was left out of the bar', async () => {
      const w = mountPage([
        acc(USD_ID, { bank: 'A' }),
        acc(EUR_ID, { bank: 'B' }),
        acc(RUB_ID, { bank: 'C', balance: '-5' }),
      ]);
      await flushPromises();
      expect(w.text()).toContain('В полосу не вошёл долг: C.');
    });

    it('lets the page scroll from the bar without selecting the bank under the finger', async () => {
      const w = mountPage([
        acc(USD_ID, { bank: 'A', balance: '75' }),
        acc(EUR_ID, { bank: 'B', balance: '25' }),
      ]);
      await flushPromises();
      const slider = w.get('[role="slider"]');
      const capture = vi.fn();
      slider.element.setPointerCapture = capture;
      vi.spyOn(slider.get('span').element, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(0, 0, 150, 52),
      );
      const point = async (type: string, clientX: number, clientY: number) => {
        slider.element.dispatchEvent(
          new PointerEvent(type, {
            pointerType: 'touch',
            pointerId: 1,
            isPrimary: true,
            clientX,
            clientY,
          }),
        );
        await flushPromises();
      };
      expect(slider.attributes('aria-valuenow')).toBe('1');
      await point('pointerdown', 140, 10);
      await point('pointermove', 160, 45);
      expect(slider.attributes('aria-valuenow')).toBe('1');
      expect(capture).not.toHaveBeenCalled();
      await point('pointercancel', 160, 45);

      await point('pointerdown', 140, 10);
      await point('pointermove', 160, 12);
      expect(slider.attributes('aria-valuenow')).toBe('2');
      expect(capture).toHaveBeenCalledWith(1);
      await point('pointerup', 160, 12);
    });

    it('offers the largest bank then follows arrows, end, home and escape', async () => {
      const w = mountPage([
        acc(USD_ID, { bank: 'A', balance: '10' }),
        acc(EUR_ID, { bank: 'B', balance: '90' }),
      ]);
      await flushPromises();
      const slider = w.get('[role="slider"]');
      expect(slider.attributes('aria-valuenow')).toBe('2');
      expect(plain(slider.attributes('aria-valuetext')!)).toBe('B, 90 %');
      for (const [key, n] of [
        ['Home', '1'],
        ['ArrowRight', '2'],
        ['ArrowLeft', '1'],
        ['End', '2'],
        ['Home', '1'],
        ['Escape', '2'],
      ]) {
        await slider.trigger('keydown', { key });
        expect(slider.attributes('aria-valuenow')).toBe(n);
      }
      expect(w.text()).toContain('Больше всего: B');
    });
    it('has the same page, including the slider, either side of zero when hidden', async () => {
      stillClock();
      const masked = amountsSwitch(false);
      async function read(balance: string) {
        const w = mountPage([acc(USD_ID, { bank: 'A', balance }), acc(EUR_ID, { bank: 'B' })]);
        await flushPromises();
        expect(leaks(w.element, ['7428731'])).not.toEqual([]);
        masked.value = true;
        await flushPromises();
        expect(leaks(w.element, ['7428731'])).toEqual([]);
        const slider = w.get('[role="slider"]');
        expect(slider.attributes('aria-valuetext')).toBe('A');
        expect(slider.attributes('aria-valuemax')).toBe('2');
        expect(w.text()).not.toMatch(/%|долг|Остальные/);
        const result = page(w);
        w.unmount();
        masked.value = false;
        return result;
      }
      expect(await read('7428731')).toEqual(await read('-7428731'));
    });
    it('has a name for accounts with no provider at all', async () => {
      const w = mountPage([acc(USD_ID, { bank: ' ' })]);
      await flushPromises();
      expect(headings(w)).toEqual([ru.accounts.noProvider]);
    });

    it('writes the display currency under a foreign amount only', async () => {
      const w = mountPage([acc(USD_ID, {}), acc(EUR_ID, { currency: 'EUR' })]);
      await flushPromises();

      expect(converted(w, USD_ID).exists()).toBe(false);
      expect(plain(converted(w, EUR_ID).text())).toContain('116,00');

      useDisplayCurrency().set('EUR');
      await flushPromises();
      expect(converted(w, EUR_ID).exists()).toBe(false);
      expect(plain(converted(w, USD_ID).text())).toContain('86,21');
    });

    it('shows a missing rate instead of zero only while amounts are visible', async () => {
      const masked = amountsSwitch();
      connected = [...currencies, { ...currencies[0], code: 'GEL' }];
      const w = mountPage([
        acc(USD_ID, { bank: 'Alpha' }),
        acc(EUR_ID, { bank: 'Alpha', currency: 'GEL' }),
      ]);
      await flushPromises();

      expect(converted(w, EUR_ID).text()).toBe(ru.accounts.noRate);
      expect(row(w, EUR_ID).text()).not.toMatch(/\b0,00/);
      expect(w.find('[data-testid="account-provider-total"]').exists()).toBe(false);

      masked.value = true;
      await flushPromises();
      expect(row(w, EUR_ID).text()).not.toContain(ru.accounts.noRate);
    });

    it('says that no balance was written, and does not convert the zero it never was', async () => {
      const w = mountPage([acc(EUR_ID, { currency: 'EUR', balance: null })]);
      await flushPromises();

      expect(row(w, EUR_ID).text()).toContain(ru.accounts.noBalance);
      expect(converted(w, EUR_ID).exists()).toBe(false);
      expect(row(w, EUR_ID).find('[data-amount]').exists()).toBe(false);
    });

    it('gives no total that leaves an account out, and says which are left out of the one on top', async () => {
      const w = mountPage([
        acc(USD_ID, { bank: 'Alpha' }),
        acc(EUR_ID, { bank: 'Alpha', balance: null }),
        acc(RUB_ID, { bank: 'Beta', balance: null }),
      ]);
      await flushPromises();

      expect(w.find('[data-testid="account-provider-total"]').exists()).toBe(false);
      expect(w.get('[data-testid="accounts-unwritten"]').text()).toBe(
        'Без остатка: 2 счёта. Они не вошли в сумму.',
      );
    });

    it('leads every row with the picture of its kind, painted or not, whatever its country', async () => {
      const w = mountPage([
        acc(USD_ID, { kind: 'card', cardNetwork: 'Visa', colorway: 'red' }),
        acc(EUR_ID, { kind: 'card', cardNetwork: 'Mir', country: 'DE', currency: 'EUR' }),
        acc(RUB_ID, { kind: 'deposit' }),
      ]);
      await flushPromises();

      const marks = w.findAll(`${ROW} [data-kind]`);
      expect(marks.map((m) => m.attributes('data-kind'))).toEqual(['card', 'card', 'deposit']);
      expect(marks[0]!.attributes('style')).toContain('--mm-card-hue: 29');
      expect(marks[1]!.attributes('style')).toContain('--mm-card-hue: 242');
      expect(marks[1]!.attributes('style')).toBe(marks[2]!.attributes('style'));
      expect(row(w, RUB_ID).text()).toContain(ru.accounts.kind.deposit);
    });

    it('writes a code only beside a sign that another currency on the screen has', async () => {
      connected = [...currencies, { ...currencies[0], code: 'CAD' }];
      const code = '[data-testid="account-row-own"] [data-slot="amount-code"]';
      const alone = mountPage([acc(USD_ID, {}), acc(EUR_ID, { currency: 'EUR' })]);
      await flushPromises();
      expect(alone.find(code).exists()).toBe(false);
      alone.unmount();

      const w = mountPage([
        acc(USD_ID, {}),
        acc(EUR_ID, { currency: 'EUR' }),
        acc(RUB_ID, { currency: 'CAD' }),
      ]);
      await flushPromises();
      expect(w.findAll(code).map((c) => c.text())).toEqual(['USD', 'CAD']);
      expect(w.find('[data-testid="capital-total"] [data-slot="amount-code"]').text()).toBe('USD');
    });
  });

  /* The sheet renders into a portal, so it is looked for in the document. */
  const inSheet = <E extends Element = HTMLElement>(selector: string) =>
    document.querySelector<E>(`[data-testid="accounts-filter-sheet"] ${selector}`);
  async function openFilters(w: ReturnType<typeof mountPage>) {
    await w.get('[data-testid="accounts-filter-open"]').trigger('click');
    await flushPromises();
  }
  async function pickMany(picker: string, codes: string[]) {
    inSheet(`[data-testid="${picker}"] [data-testid$="-trigger"]`)!.click();
    await flushPromises();
    for (const code of codes) {
      document.querySelector<HTMLElement>(`[data-testid$="-option-${code}"]`)!.click();
      await flushPromises();
    }
    /* Escape closes the list first; a second one would close the sheet. */
    document
      .querySelector('[role="listbox"]')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flushPromises();
  }
  async function apply() {
    inSheet('[data-testid="filter-apply"]')!.click();
    await flushPromises();
  }
  const cardHrefs = (w: ReturnType<typeof mountPage>) =>
    w.findAll(ROW).map((c) => c.attributes('href'));

  const THREE = () => [
    acc(USD_ID, {}),
    acc(EUR_ID, { currency: 'EUR', country: 'DE' }),
    acc(RUB_ID, { currency: 'RUB', country: 'DE', kind: 'bank_account' }),
  ];

  it('offers one filter button where the currency list stood', async () => {
    const w = mountPage(THREE());
    await flushPromises();

    expect(w.find('select').exists()).toBe(false);
    const button = w.get('[data-testid="accounts-filter-open"]');
    expect(button.text()).toBe(ru.accounts.filter.open);
    expect(w.find('[data-testid="accounts-filter-count"]').exists()).toBe(false);

    await openFilters(w);
    expect(inSheet('h2, [id]')).not.toBeNull();
    expect(document.body.textContent).toContain(ru.accounts.filter.title);
  });

  it('narrows the list, the count and the total to several currencies at once', async () => {
    const w = mountPage(THREE());
    await flushPromises();
    await openFilters(w);

    await pickMany('filter-currency', ['EUR', 'RUB']);
    expect(
      [
        ...document.querySelectorAll('[data-testid="filter-currency"] [data-slot="filter-chip"]'),
      ].map((c) => c.textContent?.trim()),
    ).toHaveLength(2);
    await apply();

    expect(cardHrefs(w)).toEqual([`/accounts/${EUR_ID}`, `/accounts/${RUB_ID}`]);
    expect(w.get('[data-testid="accounts-count"]').text()).toContain('2');
    // EUR 100 at 1.16 and RUB 100 at 0.0125: 116 + 1.25.
    expect(w.get('[data-testid="capital-total"]').text()).toContain('117');
    expect(w.get('[data-testid="accounts-filter-count"]').text()).toBe('2');
    expect(w.get('[data-testid="accounts-filter-open"]').attributes('aria-label')).toBe(
      'Фильтры, включено 2',
    );
  });

  it('drops one chosen value from its chip and leaves the rest', async () => {
    const w = mountPage(THREE());
    await flushPromises();
    await openFilters(w);
    await pickMany('filter-currency', ['EUR', 'RUB']);
    await apply();

    const chips = w.findAll('[data-slot="filter-chip"]');
    expect(chips.map((c) => c.text())).toEqual(['EUR', 'RUB']);
    await chips[0]!.get('[data-slot="filter-chip-remove"]').trigger('click');

    expect(cardHrefs(w)).toEqual([`/accounts/${RUB_ID}`]);
    expect(w.get('[data-testid="accounts-filter-count"]').text()).toBe('1');
  });

  it('combines groups: a country and a kind must both hold', async () => {
    const w = mountPage([
      ...THREE(),
      acc(CARD_ID, { kind: 'card', cardType: 'debit', country: 'DE', cardExpires: '2030-01-01' }),
    ]);
    await flushPromises();
    await openFilters(w);

    await pickMany('filter-country', ['DE']);
    inSheet('[data-testid="filter-kind-card"]')!.click();
    await flushPromises();
    await apply();

    expect(cardHrefs(w)).toEqual([`/accounts/${CARD_ID}`]);
  });

  it('does not touch the screen until the filter is applied', async () => {
    const w = mountPage(THREE());
    await flushPromises();
    await openFilters(w);

    inSheet('[data-testid="filter-kind-bank_account"]')!.click();
    await flushPromises();
    expect(cardHrefs(w)).toHaveLength(3);

    await apply();
    expect(cardHrefs(w)).toEqual([`/accounts/${RUB_ID}`]);
  });

  it('resets every filter from the sheet', async () => {
    const w = mountPage(THREE());
    await flushPromises();
    await openFilters(w);
    await pickMany('filter-currency', ['EUR']);
    await apply();
    expect(cardHrefs(w)).toHaveLength(1);

    await openFilters(w);
    inSheet('[data-testid="filter-reset"]')!.click();
    await flushPromises();

    expect(cardHrefs(w)).toHaveLength(3);
    expect(w.find('[data-slot="filter-chip"]').exists()).toBe(false);
    expect(w.find('[data-testid="accounts-filter-count"]').exists()).toBe(false);
  });

  it('says when nothing is left, and brings everything back in one tap', async () => {
    const w = mountPage(THREE());
    await flushPromises();
    await openFilters(w);

    const min = inSheet<HTMLInputElement>('[data-testid="filter-min"] input')!;
    min.value = '1,000';
    min.dispatchEvent(new Event('input'));
    await flushPromises();
    expect(inSheet<HTMLButtonElement>('[data-testid="filter-apply"]')!.disabled).toBe(true);
    min.value = '1000000';
    min.dispatchEvent(new Event('input'));
    await flushPromises();
    expect(inSheet<HTMLButtonElement>('[data-testid="filter-apply"]')!.disabled).toBe(false);
    await apply();

    expect(w.find(ROW).exists()).toBe(false);
    expect(w.get('[data-testid="accounts-filter-empty"]').text()).toContain(
      ru.accounts.filter.empty,
    );
    await w.get('[data-testid="accounts-filter-empty-reset"]').trigger('click');
    expect(cardHrefs(w)).toHaveLength(3);
  });

  it('closes on Escape and puts focus back on the filter button', async () => {
    const w = mountPage(THREE());
    await flushPromises();
    const button = w.get('[data-testid="accounts-filter-open"]');
    (button.element as HTMLElement).focus();
    await openFilters(w);
    expect(button.attributes('aria-expanded')).toBe('true');

    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await flushPromises();

    expect(inSheet('*')).toBeNull();
    expect(document.activeElement).toBe(button.element);
  });

  it('asks about cards only once an account is a card that says', async () => {
    const w = mountPage(THREE());
    await flushPromises();
    await openFilters(w);
    expect(inSheet('[data-testid="filter-card-type"]')).toBeNull();
    expect(inSheet('[data-testid="filter-expiry"]')).toBeNull();
    w.unmount();
    document.body.innerHTML = '';

    const withCard = mountPage([
      ...THREE(),
      acc(CARD_ID, { kind: 'card', cardType: 'credit', cardExpires: '2030-01-01' }),
    ]);
    await flushPromises();
    await openFilters(withCard);
    expect(inSheet('[data-testid="filter-card-type"]')).not.toBeNull();
    expect(inSheet('[data-testid="filter-expiry"]')).not.toBeNull();
  });

  it('waits with a list-shaped skeleton instead of claiming the filter found nothing', async () => {
    const w = mountPage([acc(USD_ID, {})]);

    expect(w.find('[data-testid="accounts-loading"]').exists()).toBe(true);
    expect(w.find('[data-testid="accounts-total-loading"]').exists()).toBe(true);
    expect(w.find('[data-testid="accounts-filter-empty"]').exists()).toBe(false);

    await flushPromises();

    expect(w.find('[data-testid="accounts-loading"]').exists()).toBe(false);
  });

  it('offers the first account when there is none', async () => {
    const w = mountPage([]);
    await flushPromises();

    expect(w.get('[data-testid="accounts-add"]').attributes('href')).toBe('/accounts/new');
    expect(w.find(ROW).exists()).toBe(false);
  });

  it('exposes the archived disclosure state to assistive tech', async () => {
    const w = mountPage([acc(ARCHIVED_ID, { archivedAt: '2026-01-01T00:00:00.000Z' })]);
    await flushPromises();

    const toggle = w.get('button[aria-controls="archived-accounts"]');
    expect(toggle.attributes('aria-expanded')).toBe('false');
    expect(w.find(`[data-testid="account-row-${ARCHIVED_ID}"]`).exists()).toBe(false);

    await toggle.trigger('click');

    expect(toggle.attributes('aria-expanded')).toBe('true');
    expect(w.find(`[data-testid="account-row-${ARCHIVED_ID}"]`).exists()).toBe(true);
  });

  it('reloads the accounts and asks for fresh rates when the list is pulled down', async () => {
    paths.length = 0;
    toast.mockClear();
    const w = mountPage([acc(USD_ID, {})]);
    await flushPromises();
    const before = paths.length;

    await pull(w);

    expect(paths.slice(before)).toContain('/rates/refresh');
    expect(paths.slice(before)).toContain('/accounts');
    expect(toast).not.toHaveBeenCalled();
  });

  it('still reloads the accounts when the rates cannot be fetched, and says so', async () => {
    paths.length = 0;
    toast.mockClear();
    const w = mountPage([acc(USD_ID, {})], false, 502);
    await flushPromises();
    const before = paths.length;

    await pull(w);

    expect(paths.slice(before)).toContain('/accounts');
    expect(toast).toHaveBeenCalledWith(ru.rates.refreshFailed);
    expect(w.find('[data-testid="capital-total"]').exists()).toBe(true);
  });
  /*
   * The skeleton promises that the stack is on its way. These are the cases
   * where it is not, and each says what will bring it back: the connection,
   * another try, or fresh rates.
   */
  describe('when the accounts cannot be shown', () => {
    it('says it is offline instead of loading for ever when nothing was saved on the device', async () => {
      onlineManager.setOnline(false);
      unreachable = () => true;
      client = appClient();
      const w = mountPage([acc(USD_ID, {})]);
      await settle();

      const offline = w.get('[data-testid="accounts-offline"]');
      expect(offline.text()).toContain(ru.accounts.offline.title);
      expect(offline.get('button').text()).toBe(ru.accounts.offline.retry);
      expect(w.find('[data-testid="accounts-loading"]').exists()).toBe(false);
    });

    /*
     * A cold start offline: the query client starts out believing it is
     * online, so the retry goes out as well and fails rather than pausing.
     */
    it('says it is offline on a cold start with no connection', async () => {
      unreachable = () => true;
      client = appClient();
      const w = mountPage([acc(USD_ID, {})]);
      await settle();

      expect(w.find('[data-testid="accounts-offline"]').exists()).toBe(true);
      expect(w.find('[data-testid="accounts-error"]').exists()).toBe(false);
      expect(w.find('[data-testid="accounts-loading"]').exists()).toBe(false);
    });

    it('says it is offline when the rates never came, even though the accounts did', async () => {
      onlineManager.setOnline(false);
      unreachable = (path) => path.startsWith('/rates');
      client = appClient();
      const w = mountPage([acc(USD_ID, {})]);
      await settle();

      expect(w.find('[data-testid="accounts-offline"]').exists()).toBe(true);
      expect(w.find('[data-testid="accounts-loading"]').exists()).toBe(false);
      // No figure is better than a placeholder for one: the total is not on its way.
      expect(w.find('[data-testid="accounts-total-loading"]').exists()).toBe(false);
    });

    it('fills in by itself once the connection comes back', async () => {
      onlineManager.setOnline(false);
      unreachable = () => true;
      client = appClient();
      const w = mountPage([acc(USD_ID, {})]);
      await settle();
      expect(w.find('[data-testid="accounts-offline"]').exists()).toBe(true);

      unreachable = () => false;
      onlineManager.setOnline(true);
      await settle();

      expect(w.find('[data-testid="accounts-offline"]').exists()).toBe(false);
      expect(w.findAll(ROW)).toHaveLength(1);
    });

    it('says the accounts did not load and offers another try', async () => {
      failing = '/accounts';
      const w = mountPage([acc(USD_ID, {})]);
      await settle();

      const error = w.get('[data-testid="accounts-error"]');
      expect(error.text()).toContain(ru.accounts.error.title);
      expect(w.find('[data-testid="accounts-loading"]').exists()).toBe(false);

      failing = undefined;
      await error.get('button').trigger('click');
      await settle();

      expect(w.find('[data-testid="accounts-error"]').exists()).toBe(false);
      expect(w.findAll(ROW)).toHaveLength(1);
    });

    it('says the total cannot be made when everything answered and the rates are unusable', async () => {
      connected = [];
      const w = mountPage([acc(USD_ID, {})]);
      await settle();

      const missing = w.get('[data-testid="accounts-missing"]');
      expect(missing.text()).toContain(ru.accounts.missing.title);
      expect(w.find('[data-testid="accounts-loading"]').exists()).toBe(false);

      connected = currencies;
      paths.length = 0;
      await missing.get('button').trigger('click');
      await settle();

      expect(paths).toContain('/rates/refresh');
      expect(w.find('[data-testid="accounts-missing"]').exists()).toBe(false);
      expect(w.findAll(ROW)).toHaveLength(1);
    });
  });
});
