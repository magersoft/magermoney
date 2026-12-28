import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin, onlineManager } from '@tanstack/vue-query';
import { createPinia } from 'pinia';
import { createI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter } from 'vue-router';
import { colourOf, contrast, formPlacements, paint, surfaces } from '@magermoney/ui/test/paint';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';
import { ruPlural } from '../src/app/i18n.js';
import { defaultQueryOptions } from '../src/app/query.js';
import { API_KEY } from '../src/shared/api/use-api.js';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import { useSessionStore } from '../src/modules/auth/infrastructure/session-store.js';
import DashboardPage from '../src/modules/dashboard/ui/DashboardPage.vue';
import { budget, octoberClosed, septemberLegacy } from './fixtures/snapshots.js';
import { amountsSwitch, giveWidth, page, stillClock } from './fixtures/hidden-amounts.js';

const toast = vi.fn();
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast }) };
});

/** Every path the mounted screen asked for, in order. */
const paths: string[] = [];

const SRC = '11111111-1111-4111-8111-111111111111';
const ACCOUNT = '22222222-2222-4222-8222-222222222222';
const profile = {
  id: '99999999-9999-4999-8999-999999999999',
  displayName: 'Влад',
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
];
const rates = [{ base: 'EUR', quote: 'USD', value: '1.2', date: '2026-09-17', source: 'api' }];
/* What `/rates/history` answers; a test sets EUR moving inside the month. */
let historyRows: unknown[] = rates;
/* What `/rates` answers; a test gives one currency an older day. */
let rateRows: unknown[] = rates;
let profileAnswer = async () => json(profile);
const account = {
  id: ACCOUNT,
  name: 'Card',
  bank: 'Bank',
  country: 'PT',
  currency: 'USD',
  kind: 'cash',
  cardType: null,
  isSpending: true,
  isPinned: true,
  cardLast4: null,
  cardNetwork: null,
  cardTier: null,
  cardExpires: null,
  colorway: null,
  note: null,
  sortOrder: 0,
  archivedAt: null,
  goalId: null,
  balance: '800',
  balanceRecordedAt: null,
};
const sourceDto = {
  id: SRC,
  name: 'Job',
  grossAmount: '3000',
  currency: 'USD',
  taxRate: '0',
  commissionRate: '0',
  payDays: [10, 25],
  isPrimary: true,
  activeFrom: '2026-01-01',
  activeTo: null,
  defaultAccountId: null,
  netMonthly: '3000',
};
/** Its currency has no rate in the table above, so the month cannot price it. */
const unratedSourceDto = {
  ...sourceDto,
  id: '66666666-6666-4666-8666-666666666666',
  name: 'Lessons',
  currency: 'RUB',
  grossAmount: '50000',
  netMonthly: '50000',
  isPrimary: false,
};
const inflowDto = {
  id: '33333333-3333-4333-8333-333333333333',
  incomeSourceId: SRC,
  amount: '1500',
  currency: 'USD',
  receivedOn: '2026-09-10',
  realisedRateToUsd: null,
  accountId: null,
  creditedAmount: null,
  realisedRate: null,
  note: null,
};
/** Last month's receipt: what the income tile measures this month against. */
const lastMonthInflowDto = {
  ...inflowDto,
  id: '88888888-8888-4888-8888-888888888888',
  amount: '1000',
  receivedOn: '2026-08-12',
};
/** A source paid in euros, so its receipts need the rate of their day. */
const euroSourceDto = {
  ...sourceDto,
  id: '12121212-1212-4212-8212-121212121212',
  name: 'Freelance',
  currency: 'EUR',
  grossAmount: '200',
  netMonthly: '200',
  payDays: [],
  isPrimary: false,
};
const euroInflowDto = {
  ...inflowDto,
  id: '13131313-1313-4313-8313-131313131313',
  incomeSourceId: euroSourceDto.id,
  amount: '100',
  currency: 'EUR',
};
const expenseDto = {
  id: '44444444-4444-4444-8444-444444444444',
  categoryId: '55555555-5555-4555-8555-555555555555',
  name: 'Rent',
  amount: '1000',
  currency: 'EUR',
  period: 'monthly',
  billingDay: 5,
  billingMonth: null,
  isEssential: true,
  activeFrom: '2026-01-01',
  activeTo: null,
};
/** No billing day: the Upcoming list cannot place it, so it is only ever a count. */
const undatedExpenseDto = {
  ...expenseDto,
  id: '77777777-7777-4777-8777-777777777777',
  name: 'Gym',
  amount: '30',
  currency: 'USD',
  billingDay: null,
  isEssential: false,
};
const bitcoin = {
  id: '14141414-1414-4414-8414-141414141414',
  name: 'Wallet',
  icon: null,
  color: null,
  currency: 'BTC',
  countsInTotal: true,
  acquiredOn: null,
  purchasePrice: null,
  archivedAt: null,
  value: '0.1',
  valuedOn: '2026-09-01',
};
/** ru-RU groups with a non-breaking space; the assertions care about the digits, not the codepoint. */
const norm = (text: string) => text.replace(/\s/g, ' ');
const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

/** The path the fake API is currently refusing; a test clears it to let the retry succeed. */
let failing: string | undefined;
/** Requests that never reach the API, the way `fetch` rejects with no connection. */
let unreachable: (path: string) => boolean = () => false;
/** Requests that are on their way and never come back in this test. */
let inFlight: (path: string) => boolean = () => false;
/** The connected currencies the fake API answers with; a test empties it to leave the rates unusable. */
let connected: unknown[] = currencies;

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

function mountPage(
  data: {
    sources: unknown[];
    inflows: unknown[];
    expenses: unknown[];
    accounts?: unknown[];
    snapshots?: unknown[];
    assets?: unknown[];
    budgets?: unknown[];
  },
  failsOn?: string,
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  locale: 'ru' | 'en' = 'ru',
) {
  resetDisplayCurrency();
  failing = failsOn;
  const fetch = vi.fn(async (path: string) => {
    paths.push(path);
    if (unreachable(path)) throw new TypeError('Failed to fetch');
    if (inFlight(path)) return new Promise<Response>(() => {});
    if (failing && path.startsWith(failing)) return new Response('boom', { status: 500 });
    if (path === '/rates/refresh')
      return json({ stored: 2, refreshed: true, refreshedAt: '2026-09-20T09:00:00.000Z' });
    if (path === '/me') return profileAnswer();
    if (path === '/me/currencies') return json(connected);
    if (path.startsWith('/rates/history')) return json(historyRows);
    if (path.startsWith('/rates')) return json(rateRows);
    if (path === '/accounts') return json(data.accounts ?? [account]);
    if (path.startsWith('/income-sources')) return json(data.sources);
    if (path.startsWith('/inflows')) return json(data.inflows);
    if (path === '/expenses') return json(data.expenses);
    if (path === '/budgets') return json(data.budgets ?? []);
    if (path === '/assets') return json(data.assets ?? []);
    if (path === '/snapshots') return json(data.snapshots ?? []);
    return json([]); // expense-categories
  });
  const blank = { template: '<div />' };
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: DashboardPage },
      { path: '/accounts', name: 'accounts', component: blank },
      { path: '/accounts/new', name: 'account-new', component: blank },
      { path: '/accounts/:id', name: 'account', component: blank },
      { path: '/plan', name: 'plan', component: blank },
      { path: '/plan/income/:id', name: 'income-source', component: blank },
      { path: '/settings/rates', name: 'rates', component: blank },
      { path: '/close', name: 'close-month', component: blank },
      { path: '/goals', name: 'savings', component: blank },
    ],
  });
  const pinia = createPinia();
  useSessionStore(pinia).follow({ id: profile.id, email: 'greeting-sentinel@example.test' }, null);
  return mount(DashboardPage, {
    global: {
      plugins: [
        pinia,
        [VueQueryPlugin, { queryClient }],
        createI18n({
          legacy: false,
          locale,
          messages: { ru, en },
          pluralRules: { ru: ruPlural },
        }),
        router,
      ],
      provide: { [API_KEY as unknown as string]: { fetch } },
      stubs: { Motion: { template: '<div><slot /></div>' } },
    },
  });
}

describe('DashboardPage', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-17T09:00:00.000Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
    onlineManager.setOnline(true);
    unreachable = () => false;
    inFlight = () => false;
    connected = currencies;
    historyRows = rates;
    rateRows = rates;
    profileAnswer = async () => json(profile);
  });

  it('warms each tab without importing it and consumes background failures', async () => {
    const meta = document.createElement('meta');
    meta.name = 'tab-files';
    meta.content = '/assets/accounts.js /assets/plan.js /assets/goals.js';
    document.head.append(meta);
    const read = vi.fn().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', read);
    const w = mountPage({ sources: [], inflows: [], expenses: [] });
    try {
      await flushPromises();
      expect(read.mock.calls.map(([url]) => url)).toEqual(meta.content.split(' '));
    } finally {
      w.unmount();
      meta.remove();
      vi.unstubAllGlobals();
    }
  });

  it('keeps the greeting neutral until the profile supplies a name', async () => {
    let answer!: (response: Response) => void;
    profileAnswer = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    const w = mountPage({ sources: [], inflows: [], expenses: [] });
    await flushPromises();
    const greeting = w.get('[data-testid="home-greeting"]');
    expect(greeting.text()).toBe(ru.dashboard.greeting.plain);
    answer(json(profile));
    await flushPromises();
    expect(greeting.text()).toContain(profile.displayName);
    w.unmount();
  });

  it('greets the person and hands them the currency switch', async () => {
    const w = mountPage({ sources: [sourceDto], inflows: [inflowDto], expenses: [] });
    await flushPromises();
    expect(w.get('[data-testid="home-greeting"]').text()).toContain('Влад');
    expect(w.get('[data-testid="home-avatar"]').text()).toBe('В');
    expect(w.find('[data-testid="currency-switch"]').exists()).toBe(true);
  });

  /*
   * Home is the one screen whose bar is not drawn on a phone — it names
   * nothing and asks for nothing — so the face in the greeting row is the way
   * to Settings here, the way the bar's own face is on every other screen.
   */
  it('makes the face in the greeting row the way to settings', async () => {
    const w = mountPage({ sources: [sourceDto], inflows: [inflowDto], expenses: [] });
    await flushPromises();
    const avatar = w.get('[data-testid="home-avatar"]');
    expect(avatar.attributes('href')).toBe('/settings');
    expect(avatar.attributes('aria-label')).toBe('Настройки');
  });

  it('sets the total with the rates it was summed at, and what is left until payday', async () => {
    const w = mountPage({
      sources: [sourceDto, unratedSourceDto],
      inflows: [inflowDto],
      expenses: [expenseDto, undatedExpenseDto],
    });
    await flushPromises();
    expect(w.get('[data-testid="capital-total"]').text()).toContain('800');
    // The total is in USD, but the euro expense is priced on the same screen.
    expect(w.get('[data-testid="dash-rate-note"]').text()).toContain('17 сентября');
    expect(norm(w.get('[data-testid="dash-available"]').text())).toContain('800,00');
    expect(w.get('[data-testid="dash-days"]').text()).toContain('8 дней');
    expect(norm(w.get('[data-testid="dash-per-day"]').text())).toContain('100,00');
  });

  it('says nothing of a sum for each day where no account is for spending', async () => {
    const w = mountPage({
      sources: [sourceDto],
      inflows: [],
      expenses: [],
      accounts: [{ ...account, isSpending: false }],
    });
    await flushPromises();
    expect(w.find('[data-testid="dash-available"]').exists()).toBe(false);
  });

  it('lays the accounts out as cards that end with the way to add one', async () => {
    const w = mountPage({ sources: [sourceDto], inflows: [inflowDto], expenses: [] });
    await flushPromises();
    const strip = w.get('[data-slot="account-card-strip"]');
    expect(strip.text()).toContain('Card');
    expect(strip.find(`a[href="/accounts/${ACCOUNT}"]`).exists()).toBe(true);
    expect(strip.get('[data-slot="add-account-tile"]').attributes('href')).toBe('/accounts/new');
  });

  it('keeps the strip to the pinned accounts, in the order they are listed', async () => {
    const other = { ...account, id: '44444444-4444-4444-8444-444444444444', name: 'Savings' };
    const pinnedLater = {
      ...account,
      id: '55555555-5555-4555-8555-555555555555',
      name: 'Cash',
      sortOrder: 2,
    };
    const w = mountPage({
      sources: [sourceDto],
      inflows: [inflowDto],
      expenses: [],
      accounts: [account, { ...other, isPinned: false }, pinnedLater],
    });
    await flushPromises();
    const strip = w.get('[data-slot="account-card-strip"]');
    const names = strip.findAll('[data-slot="account-card"]').map((c) => c.text());
    expect(names).toHaveLength(2);
    expect(names[0]).toContain('Card');
    expect(names[1]).toContain('Cash');
    expect(strip.text()).not.toContain('Savings');
  });

  /*
   * A blank rail is a worse arrival than a pick nobody made, so the first few
   * stand in — and the strip says so, rather than passing them off as chosen.
   */
  it('stands the first three accounts in while none is starred, and says they are a stand-in', async () => {
    const more = ['Savings', 'Cash', 'Broker', 'Vault'].map((name, i) => ({
      ...account,
      id: `4444444${i}-4444-4444-8444-444444444444`,
      name,
      sortOrder: i + 1,
      isPinned: false,
    }));
    const w = mountPage({
      sources: [sourceDto],
      inflows: [inflowDto],
      expenses: [],
      accounts: [{ ...account, isPinned: false }, ...more],
    });
    await flushPromises();
    const strip = w.get('[data-slot="account-card-strip"]');
    const names = strip.findAll('[data-slot="account-card"]').map((c) => c.text());
    expect(names).toHaveLength(3);
    expect(names[0]).toContain('Card');
    expect(names[2]).toContain('Cash');
    expect(strip.text()).not.toContain('Broker');
    // Nothing is starred, so no card wears the mark a chosen one would.
    expect(strip.find('[data-slot="account-card-pinned"]').exists()).toBe(false);
    expect(w.get('[data-testid="dash-accounts-unpinned"]').text()).toBe(
      ru.dashboard.accounts.unpinned,
    );
    // The add tile is still the end of the rail, the way it is with a pick.
    expect(strip.get('[data-slot="add-account-tile"]').attributes('href')).toBe('/accounts/new');
    expect(w.get('[data-testid="dash-accounts-all"]').attributes('href')).toBe('/accounts');
  });

  /* One star ends the stand-in outright: the rail is the pick, however short. */
  it('drops the stand-in the moment a single account is starred', async () => {
    const w = mountPage({
      sources: [sourceDto],
      inflows: [inflowDto],
      expenses: [],
      accounts: [
        { ...account, isPinned: false, name: 'Savings' },
        { ...account, id: '44444444-4444-4444-8444-444444444444', name: 'Cash', sortOrder: 1 },
      ],
    });
    await flushPromises();
    const strip = w.get('[data-slot="account-card-strip"]');
    expect(strip.findAll('[data-slot="account-card"]')).toHaveLength(1);
    expect(strip.text()).toContain('Cash');
    expect(w.find('[data-testid="dash-accounts-unpinned"]').exists()).toBe(false);
  });

  describe('the close reminder', () => {
    const reminder = (w: ReturnType<typeof mountPage>) =>
      w.find('[data-testid="dash-close-reminder"]');

    it('says above the stats tiles that August waits for its pay', async () => {
      // Job pays on the 10th; nothing has come this month yet.
      const w = mountPage({ sources: [sourceDto], inflows: [], expenses: [] });
      await flushPromises();
      const block = reminder(w);
      expect(block.text().replace(/\s+/g, ' ')).toContain('Август не закрыт · ждём: Job');
      expect(block.attributes('href')).toBe('/close');
      expect(w.get('[data-testid="dash-history"]').element.contains(block.element)).toBe(false);
      const tiles = w.get('[data-testid="dash-stat-income"]').element;
      expect(
        block.element.compareDocumentPosition(tiles) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it('offers to close August once its pay has come', async () => {
      const w = mountPage({ sources: [sourceDto], inflows: [inflowDto], expenses: [expenseDto] });
      await flushPromises();
      expect(reminder(w).text()).toContain('Можно закрыть август');
      expect(w.findAll('[data-testid="dash-close-reminder"]')).toHaveLength(1);
      expect(
        reminder(w).element.compareDocumentPosition(
          w.get('[data-testid="dash-rate-note"]').element,
        ) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      /* There is something to do now, so it is above the accounts, with the capital. */
      expect(w.get('[data-testid="dash-history"]').element.contains(reminder(w).element)).toBe(
        true,
      );
    });

    it('says nothing while the income sources are on their way, rather than "can close"', async () => {
      inFlight = (path) => path.startsWith('/income-sources');
      const w = mountPage({ sources: [sourceDto], inflows: [], expenses: [] });
      await flushPromises();
      expect(w.find('[data-testid="dash-loading"]').exists()).toBe(true);
      expect(reminder(w).exists()).toBe(false);
    });

    it('says nothing while the receipts are on their way, rather than "waiting"', async () => {
      inFlight = (path) => path.startsWith('/inflows');
      const w = mountPage({ sources: [sourceDto], inflows: [inflowDto], expenses: [] });
      await flushPromises();
      expect(reminder(w).exists()).toBe(false);
    });

    it('is not there when August is closed', async () => {
      const w = mountPage({
        sources: [sourceDto],
        inflows: [],
        expenses: [],
        snapshots: [{ ...septemberLegacy, month: '2026-08' }],
      });
      await flushPromises();
      expect(w.find('[data-testid="dash-stat-income"]').exists()).toBe(true);
      expect(reminder(w).exists()).toBe(false);
    });

    it('is not there with no account to close a month with', async () => {
      const w = mountPage({
        sources: [sourceDto],
        inflows: [],
        expenses: [],
        accounts: [{ ...account, archivedAt: '2026-06-01T00:00:00.000Z' }],
      });
      await flushPromises();
      expect(w.find('[data-testid="dash-stat-income"]').exists()).toBe(true);
      expect(reminder(w).exists()).toBe(false);
    });
  });

  it('sets what came in and what the month costs against the month before', async () => {
    const w = mountPage({
      sources: [sourceDto],
      inflows: [inflowDto, lastMonthInflowDto],
      expenses: [expenseDto],
    });
    await flushPromises();
    const income = w.get('[data-testid="dash-stat-income"]');
    expect(norm(income.text())).toContain('1 500,00');
    expect(income.get('[data-slot="stat-tile-label"]').text()).toBe('Поступило в сентябре');
    // Beside it last month's figure, as an amount: half a month is not "down by half".
    expect(norm(income.get('[data-slot="stat-tile-note"]').text())).toBe('$ 1 000,00 в августе');
    expect(income.find('[data-slot="stat-tile-delta"]').exists()).toBe(false);
    expect(norm(w.get('[data-testid="dash-stat-outgo"]').text())).toContain('1 200,00');
    expect(w.find('[data-testid="dash-stat-saved"]').exists()).toBe(false);
  });

  describe('once months are closed', () => {
    /** A month from the sheet holding only a USD total that matters here. */
    const sheetMonth = (month: string, usd: string, n: number) => ({
      ...septemberLegacy,
      id: `c000000${n}-0000-4000-8000-000000000000`,
      month,
      takenOn: null,
      comment: null,
      totals: [
        { currency: 'USD', amount: usd },
        { currency: 'EUR', amount: '0' },
        { currency: 'RUB', amount: '0' },
      ],
    });

    it('does not date a past plan once saved money replaces the outgo tile', async () => {
      rateRows = [{ ...rates[0], date: '2026-09-01' }];
      const w = mountPage({
        sources: [],
        inflows: [],
        expenses: [{ ...expenseDto, activeTo: '2026-08-31' }],
        snapshots: [sheetMonth('2026-07', '9000', 2), sheetMonth('2026-08', '9500', 3)],
      });
      await flushPromises();
      expect(w.find('[data-testid="dash-stat-saved"]').exists()).toBe(true);
      expect(w.find('[data-testid="dash-rate-note"]').exists()).toBe(false);
      w.unmount();
    });

    it('turns the second tile into what was put aside last, against the month before, leading to Итоги', async () => {
      const w = mountPage({
        sources: [sourceDto],
        inflows: [inflowDto],
        expenses: [expenseDto],
        snapshots: [
          sheetMonth('2026-06', '8000', 1),
          sheetMonth('2026-07', '9000', 2),
          sheetMonth('2026-08', '9500', 3),
        ],
      });
      await flushPromises();
      const tile = w.get('[data-testid="dash-stat-saved"]');
      expect(tile.get('[data-slot="stat-tile-label"]').text()).toBe('Изменение за август');
      expect(norm(tile.text())).toContain('500,00');
      // 500 after July's 1000 is less, and it is still money put aside: nothing here is red.
      expect(norm(tile.get('[data-slot="stat-tile-note"]').text())).toBe('+$ 1 000,00 в июле');
      expect(tile.find('.text-negative').exists()).toBe(false);
      expect(tile.find('.text-positive').exists()).toBe(true);
      expect(tile.attributes('href')).toBe('/goals?tab=results');
      expect(w.find('[data-testid="dash-stat-outgo"]').exists()).toBe(false);
      // The plan's outgo is still under the plan's own rule.
      expect(norm(w.get('[data-testid="dash-plan-caption"]').text())).toContain('1 200');
    });

    it('says when the month it shows leaves accounts out for want of a frozen rate', async () => {
      const july = {
        ...octoberClosed,
        id: 'c0000004-0000-4000-8000-000000000000',
        month: '2026-07',
        takenOn: '2026-08-05',
      };
      const august = {
        ...july,
        id: 'c0000005-0000-4000-8000-000000000000',
        month: '2026-08',
        takenOn: '2026-09-05',
        balances: [
          ...july.balances,
          { accountId: 'a4444444-4444-4444-8444-444444444444', amount: '500', currency: 'GBP' },
        ],
      };
      const w = mountPage({
        sources: [sourceDto],
        inflows: [inflowDto],
        expenses: [expenseDto],
        snapshots: [july, august],
      });
      await flushPromises();
      expect(w.get('[data-testid="dash-stat-saved-unpriced"]').text()).toBe(
        'В «Отложено в августе» не вошли счета без курса',
      );
      expect(
        w.get('[data-testid="dash-stat-saved"]').find('[data-slot="stat-tile-note"]').exists(),
      ).toBe(false);
    });

    it('keeps the planned outgo while the only month is the starting point', async () => {
      const w = mountPage({
        sources: [sourceDto],
        inflows: [inflowDto],
        expenses: [expenseDto],
        snapshots: [sheetMonth('2026-08', '9500', 3)],
      });
      await flushPromises();
      expect(w.find('[data-testid="dash-stat-saved"]').exists()).toBe(false);
      expect(norm(w.get('[data-testid="dash-stat-outgo"]').text())).toContain('1 200,00');
    });
  });

  it('names the receipts the day rates cannot price instead of dropping them from the tile', async () => {
    const w = mountPage({
      sources: [sourceDto, unratedSourceDto],
      inflows: [inflowDto],
      expenses: [],
    });
    await flushPromises();
    expect(w.get('[data-testid="dash-stats-unconvertible"]').text()).toContain('Lessons');
  });

  /*
   * What arrived is a fact of its day, so each receipt counts at the rate of
   * that day, not at today's: EUR was 1.10 on the 3rd and 1.20 on the 10th.
   */
  it('counts each receipt at the rate of its own day in the income tile', async () => {
    historyRows = [
      { base: 'EUR', quote: 'USD', value: '1.10', date: '2026-09-01', source: 'api' },
      { base: 'EUR', quote: 'USD', value: '1.20', date: '2026-09-08', source: 'api' },
    ];
    const w = mountPage({
      sources: [euroSourceDto],
      inflows: [
        { ...euroInflowDto, receivedOn: '2026-09-03' },
        { ...euroInflowDto, id: '99999999-9999-4999-8999-999999999991', receivedOn: '2026-09-10' },
      ],
      expenses: [],
    });
    await flushPromises();
    expect(paths).toContain('/rates/history?from=2026-08-01&to=2026-09-30');
    // 110 + 120; at today's 1.20 for both it would read 240.
    expect(norm(w.get('[data-testid="dash-stat-income"]').text())).toContain('230,00');
    expect(w.find('[data-testid="dash-stats-unconvertible"]').exists()).toBe(false);
  });

  /*
   * The unpriced receipt is last month's: the tile's change is measured
   * against it, so it is named under the tile like one of this month's.
   */
  it('keeps the totals when the day rates do not come, and names the receipts it could not price', async () => {
    const w = mountPage(
      {
        sources: [sourceDto, euroSourceDto],
        inflows: [inflowDto, { ...euroInflowDto, receivedOn: '2026-08-20' }],
        expenses: [],
      },
      '/rates/history',
    );
    await flushPromises();
    expect(w.find('[data-testid="dash-error"]').exists()).toBe(false);
    expect(norm(w.get('[data-testid="dash-stat-income"]').text())).toContain('1 500,00');
    expect(w.get('[data-testid="dash-stats-unconvertible"]').text()).toContain('Freelance');
  });

  describe('since the last close', () => {
    /** August, closed on 3 September with 600 USD and 100 EUR at 1.1: 710. Now 800 and 90 at 1.2: 908. */
    const euro = {
      ...account,
      id: '32323232-3232-4232-8232-323232323232',
      name: 'Euro',
      currency: 'EUR',
      balance: '90',
    };
    const august = (usd: string) => ({
      ...octoberClosed,
      month: '2026-08',
      takenOn: '2026-09-03',
      balances: [
        { accountId: ACCOUNT, amount: usd, currency: 'USD' },
        { accountId: euro.id, amount: '100', currency: 'EUR' },
      ],
      rates: [{ base: 'EUR', valueInUsd: '1.1' }],
    });
    const open = async (usd: string, assets?: unknown[]) => {
      const w = mountPage({
        sources: [sourceDto],
        inflows: [],
        expenses: [],
        accounts: [account, euro],
        snapshots: [august(usd)],
        ...(assets ? { assets } : {}),
      });
      await flushPromises();
      return w;
    };

    const text = (w: Awaited<ReturnType<typeof open>>, id: string) =>
      norm(w.get(`[data-testid="${id}"]`).text());
    const slider = (w: Awaited<ReturnType<typeof open>>) =>
      w.get<HTMLInputElement>('input.relief-slider');

    it('says how much more there is on the accounts, and since when', async () => {
      const w = await open('600');
      expect(text(w, 'dash-since')).toMatch(/^Стало больше на 198,00 \$.* с 3 сентября$/);
      expect(w.get('[data-testid="dash-since"]').attributes('data-direction')).toBe('more');
    });

    it.each([
      ['2026-07', '2026-08-31', 'с 31 августа'],
      ['2026-08', '2026-09-01', 'с 1 сентября'],
      ['2026-08', '2026-09-03', 'с 3 сентября'],
      ['2026-07', '2026-08-12', 'с 12 августа'],
      ['2026-05', '2026-06-11', 'с 11 июня'],
      ['2026-08', '2026-09-17', 'с 17 сентября'],
    ])('dates both the text and the slider from %s taken on %s', async (month, takenOn, since) => {
      const w = mountPage({
        sources: [],
        inflows: [],
        expenses: [],
        snapshots: [{ ...august('600'), month, takenOn }],
      });
      await flushPromises();
      expect(text(w, 'dash-since')).toContain(since);
      expect(slider(w).attributes('aria-valuetext')).toContain(since);
      w.unmount();
    });

    it('uses the previous recorded day when stepping back to a closed month', async () => {
      const w = mountPage({
        sources: [],
        inflows: [],
        expenses: [],
        snapshots: [{ ...septemberLegacy, month: '2026-06', takenOn: '2026-07-12' }, august('600')],
      });
      await flushPromises();
      await slider(w).setValue('2');
      expect(text(w, 'dash-since')).toContain('с 12 июля');
      expect(slider(w).attributes('aria-valuetext')).toContain('с 12 июля');
      w.unmount();
    });

    it('opens Итоги from the change, and the month that is being read from its own', async () => {
      const w = await open('600');
      const link = () => w.find('[data-testid="dash-since-link"]');
      expect(link().attributes('href')).toBe('/goals?tab=results');
      /* The name says what it opens, beside the change itself. */
      expect(norm(link().text())).toMatch(/Стало больше на .*Открыть итоги$/);

      await slider(w).setValue('0');
      expect(link().attributes('href')).toBe('/results/2026-08');
      expect(norm(link().text())).toMatch(/Открыть этот месяц$/);
    });

    it('leads nowhere from a month nobody recorded, or before there is a month to open', async () => {
      const gap = mountPage({
        sources: [sourceDto],
        inflows: [],
        expenses: [],
        accounts: [account, euro],
        snapshots: [{ ...august('600'), month: '2026-07' }],
      });
      await flushPromises();
      expect(gap.find('[data-testid="dash-since-link"]').exists()).toBe(true);
      await slider(gap).setValue('1');
      expect(gap.find('[data-testid="dash-since-link"]').exists()).toBe(false);

      const first = mountPage({ sources: [sourceDto], inflows: [], expenses: [] });
      await flushPromises();
      expect(text(first, 'dash-since')).toBe('Первый записанный месяц');
      expect(first.find('[data-testid="dash-since-link"]').exists()).toBe(false);
    });

    it('splits it into what was put aside and what the rates did, on one scale', async () => {
      const w = await open('600');
      /* 800 − 600 and −10 EUR at 1.2 put aside; 100 EUR repriced from 1.1 to 1.2. */
      expect(text(w, 'reason-saved')).toContain('Отложено');
      expect(text(w, 'reason-saved')).toContain('+$188,00');
      expect(text(w, 'reason-rates')).toContain('Изменение курсов');
      expect(text(w, 'reason-rates')).toContain('+$10,00');
      const length = (id: string) =>
        Number(
          /scaleX\((.+)\)/.exec(
            w.get<HTMLElement>(`[data-testid="${id}"] [data-slot="reason-bar"]`).element.style
              .transform,
          )![1],
        );
      expect(length('reason-saved') / length('reason-rates')).toBeCloseTo(18.8);
    });

    it('says less in words when there is less, not by colour alone', async () => {
      const w = await open('1000');
      expect(text(w, 'dash-since')).toContain('Стало меньше на 202,00 $');
      expect(text(w, 'reason-saved')).toContain(ru.dashboard.capital.taken);
    });

    it('says the sum on the accounts once: the headline has it now, a past month says its own', async () => {
      const w = await open('600');
      expect(w.find('[data-testid="history-total"]').exists()).toBe(false);

      await slider(w).setValue('0');
      expect(text(w, 'history-month')).toBe('На счетах, август 2026');
      expect(text(w, 'history-total')).toContain('$710,00');

      await w.get('[data-testid="history-now"]').trigger('click');
      expect(w.find('[data-testid="history-total"]').exists()).toBe(false);
    });

    it('keeps the length of the scale whichever month is read', async () => {
      const w = await open('600');
      const ends = () =>
        norm(w.get('[data-slot="reason-bars"]').text()).match(/[+−]\$ [\d ]+$/)![0];
      const now = ends();
      await slider(w).setValue('0');
      await slider(w).setValue('1');
      expect(ends()).toBe(now);
    });

    it('gives a month past the common scale one of its own, and never tears a bar off', async () => {
      const month = (at: string, takenOn: string, usd: string) => ({
        ...august(usd),
        id: `c00000${at.slice(5)}-0000-4000-8000-000000000000`,
        month: at,
        takenOn,
      });
      const w = mountPage({
        sources: [sourceDto],
        inflows: [],
        expenses: [],
        accounts: [account, euro],
        snapshots: [
          month('2026-04', '2026-05-03', '60000'),
          month('2026-05', '2026-06-03', '600'),
          month('2026-06', '2026-07-03', '700'),
          month('2026-07', '2026-08-03', '600'),
          month('2026-08', '2026-09-03', '700'),
        ],
      });
      await flushPromises();
      const reach = () =>
        Math.max(
          ...w
            .findAll<HTMLElement>('[data-slot="reason-bar"]')
            .map((b) => Math.abs(Number(/scaleX\((.+)\)/.exec(b.element.style.transform)![1]))),
        );
      const ends = () => norm(w.get('[data-slot="reason-bars"]').text());
      expect(ends()).toContain('+$ 100');

      await slider(w).setValue('1');
      expect(text(w, 'reason-saved')).toContain('−$59 400,00');
      expect(ends()).toContain('−$ 60 000');
      expect(reach()).toBeGreaterThan(0.45);
      expect(reach()).toBeLessThanOrEqual(0.5);
    });

    it('steps a month at a time by two buttons, and stops at both ends', async () => {
      const w = await open('600');
      const button = (name: string) => w.get(`button[aria-label="${name}"]`);
      expect(button('Следующий месяц').attributes('aria-disabled')).toBe('true');

      await button('Предыдущий месяц').trigger('click');
      expect(text(w, 'history-month')).toBe('На счетах, август 2026');
      expect(button('Предыдущий месяц').attributes('aria-disabled')).toBe('true');
      await flushPromises();
      expect(text(w, 'month-steps-said')).toContain('Август 2026');

      await button('Следующий месяц').trigger('click');
      expect(text(w, 'history-month')).toBe('На счетах');
    });

    it('tells the slider the change as well, and hands it the focus on the way back to now', async () => {
      const w = await open('600');
      expect(norm(slider(w).attributes('aria-valuetext')!)).toBe(
        'Сейчас: 908,00 $. Стало больше на 198,00 $ с 3 сентября',
      );
      await slider(w).setValue('0');
      expect(slider(w).attributes('aria-valuetext')).toContain('Первый записанный месяц');

      const focused = vi.spyOn(slider(w).element, 'focus');
      await w.get('[data-testid="history-now"]').trigger('click');
      expect(focused).toHaveBeenCalled();
      expect(text(w, 'history-month')).toBe('На счетах');
    });

    it('sets every amount on the scale the way the amounts beside it are set', async () => {
      const w = await open('600');
      expect(norm(w.get('[data-slot="reason-bars"]').text())).toContain('−$ 200');
    });

    it('says there is no record of a month that was skipped, and invents nothing for it', async () => {
      const w = mountPage({
        sources: [sourceDto],
        inflows: [],
        expenses: [],
        accounts: [account, euro],
        snapshots: [{ ...august('600'), month: '2026-07' }],
      });
      await flushPromises();
      /* July closed, August skipped, September is now. */
      await slider(w).setValue('1');

      expect(text(w, 'dash-since')).toBe('За этот месяц записи нет');
      expect(slider(w).attributes('aria-valuetext')).toContain('записи нет');
      expect(w.find('[data-slot="reason-bars"]').exists()).toBe(false);
      expect(w.find('[data-testid="history-total"]').exists()).toBe(false);
    });

    it('says a change that cannot be split in words and draws no bar for it', async () => {
      const w = mountPage({
        sources: [sourceDto],
        inflows: [],
        expenses: [],
        snapshots: [{ ...septemberLegacy, month: '2026-08', takenOn: null }],
      });
      await flushPromises();
      expect(w.find('[data-slot="reason-bars"]').exists()).toBe(false);
      expect(text(w, 'dash-since')).toMatch(/^Стало меньше на 9 200,00 \$.* с конца августа$/);
      expect(text(w, 'history-unsplit-why')).toBe(
        'Вместе с изменением курсов: отдельно они не записаны.',
      );
      expect(text(w, 'dash-history')).not.toContain('Отложено');
      expect(text(w, 'history-whole')).toBe('Всего на счетах, без разбивки');
    });

    it('has nothing to compare with before the first close, and says so', async () => {
      const w = mountPage({ sources: [sourceDto], inflows: [], expenses: [] });
      await flushPromises();
      expect(text(w, 'dash-since')).toBe('Первый записанный месяц');
      expect(w.find('[data-slot="reason-bars"]').exists()).toBe(false);
    });

    it('does not call now the first month where the one before cannot be shown in this currency', async () => {
      const w = mountPage({
        sources: [sourceDto],
        inflows: [],
        expenses: [],
        snapshots: [
          { ...septemberLegacy, month: '2026-08', totals: [{ currency: 'EUR', amount: '900' }] },
        ],
      });
      await flushPromises();
      expect(text(w, 'dash-since')).toBe('Сравнить не с чем: август 2026 в USD не пересчитать');
    });

    it('names a debt as one, not as nought per cent of the money', async () => {
      const w = mountPage({
        sources: [sourceDto],
        inflows: [],
        expenses: [],
        accounts: [account, { ...euro, balance: '-90' }],
      });
      await flushPromises();
      expect(text(w, 'history-currencies')).toContain('EUR долг');
      expect(text(w, 'history-currencies')).not.toMatch(/\b0 %/);
    });

    it('names every currency with its amount once opened, and takes one out of the pile', async () => {
      const w = await open('600');
      await w.get('[data-testid="history-currencies"]').trigger('click');
      /* 800 USD beside 90 EUR at 1.2: 800 of 908 and 108 of 908. */
      expect(text(w, 'history-part-USD')).toMatch(/USD.*\$800,00.*88 %/);
      expect(text(w, 'history-part-EUR')).toMatch(/EUR.*\$108,00.*12 %/);

      const usd = w.get('[data-testid="history-part-EUR"]');
      await usd.trigger('click');
      expect(usd.attributes('aria-pressed')).toBe('true');
      await usd.trigger('click');
      expect(usd.attributes('aria-pressed')).toBe('false');
    });

    it('keeps the picture itself out of the reading', async () => {
      const w = await open('600');
      const picture = w.get('[data-slot="relief-stage"] > [aria-hidden="true"]');
      expect(picture.find('button, a, input, [tabindex]').exists()).toBe(false);
    });

    it('draws nothing when there is nothing to draw', async () => {
      const w = mountPage({ sources: [], inflows: [], expenses: [], accounts: [] });
      await flushPromises();
      expect(w.find('[data-testid="dash-accounts-empty"]').exists()).toBe(true);
      expect(w.find('[data-slot="relief-stage"]').exists()).toBe(false);
    });
  });

  it('is quiet about fresh rates and loud about old ones, and leads to them either way', async () => {
    const open = async (day: string) => {
      vi.setSystemTime(new Date(`${day}T10:00:00Z`));
      const w = mountPage({
        accounts: [{ ...account, currency: 'EUR' }],
        sources: [sourceDto],
        inflows: [],
        expenses: [],
      });
      await flushPromises();
      return w.get('[data-testid="dash-rate-note"]');
    };
    const fresh = await open('2026-09-18');
    expect(fresh.attributes('data-stale')).toBeUndefined();
    expect(fresh.text()).toContain('По курсу на 17 сентября');
    expect(fresh.attributes('href')).toBe('/settings/rates');

    const old = await open('2026-09-19');
    expect(old.attributes('data-stale')).toBe('true');
    expect(old.text()).toMatch(/EUR.*17 сентября.*устарел/);
  });

  it.each([
    { kind: 'income', data: { sources: [euroSourceDto] } },
    { kind: 'expense', data: { expenses: [{ ...expenseDto, billingDay: null }] } },
    { kind: 'budget', data: { budgets: [{ ...budget, currency: 'EUR' }] } },
    { kind: 'upcoming payment', data: { expenses: [{ ...expenseDto, activeFrom: '2026-10-01' }] } },
  ])('warns once when only $kind needs a stale rate', async ({ data }) => {
    rateRows = [{ ...rates[0], date: '2026-09-01' }];
    const w = mountPage({ accounts: [], sources: [], inflows: [], expenses: [], ...data });
    await flushPromises();
    const notes = w.findAll('a[href="/settings/rates"]');
    expect(notes).toHaveLength(1);
    expect(notes[0]!.text()).toMatch(/EUR.*1 сентября.*устарел/);
    w.unmount();
  });

  it('ignores a stale rate used only by an archived account with a balance', async () => {
    rateRows = [{ ...rates[0], date: '2026-09-01' }];
    const w = mountPage({
      accounts: [
        account,
        {
          ...account,
          id: crypto.randomUUID(),
          currency: 'EUR',
          archivedAt: '2026-09-01T10:00:00Z',
        },
      ],
      sources: [],
      inflows: [],
      expenses: [],
    });
    await flushPromises();
    expect(w.find('[data-testid="capital-total"]').exists()).toBe(true);
    expect(w.find('[data-testid="dash-rate-note"]').exists()).toBe(false);
    w.unmount();
  });

  it('dates the previous outgo even when the expense ended last month', async () => {
    rateRows = [{ ...rates[0], date: '2026-09-01' }];
    const w = mountPage({
      sources: [],
      inflows: [],
      expenses: [{ ...expenseDto, activeTo: '2026-08-31' }],
    });
    await flushPromises();
    const tile = w.get('[data-testid="dash-stat-outgo"]');
    expect(norm(tile.get('[data-slot="stat-tile-note"]').text())).toBe('$ 1 200,00 в августе');
    expect(w.get('[data-testid="dash-rate-note"]').text()).toMatch(/EUR.*1 сентября.*устарел/);
    w.unmount();
  });

  it('ignores a past expense, a distant payment and an account without a balance', async () => {
    rateRows = [{ ...rates[0], date: '2026-09-01' }];
    const w = mountPage({
      accounts: [{ ...account, currency: 'EUR', balance: null }],
      sources: [{ ...euroSourceDto, activeFrom: '2027-01-01', payDays: [1] }],
      inflows: [],
      expenses: [{ ...expenseDto, activeTo: '2026-07-01' }],
    });
    await flushPromises();
    expect(w.find('[data-testid="capital-total"]').exists()).toBe(true);
    expect(w.find('[data-testid="dash-rate-note"]').exists()).toBe(false);
    w.unmount();
  });

  it('counts the rate of an asset among the days the total rests on', async () => {
    vi.setSystemTime(new Date('2026-09-18T10:00:00Z'));
    connected = [
      ...currencies,
      { ...currencies[0], code: 'BTC', kind: 'crypto', scale: 8, rateSource: 'coingecko' },
    ];
    rateRows = [
      ...rates,
      { base: 'BTC', quote: 'USD', value: '60000', date: '2026-09-12', source: 'api' },
    ];
    const w = mountPage({
      sources: [sourceDto],
      inflows: [],
      expenses: [],
      assets: [bitcoin],
    });
    await flushPromises();
    const note = w.get('[data-testid="dash-rate-note"]');
    expect(note.text()).toContain('12 сентября');
    expect(note.attributes('data-stale')).toBe('true');

    /* One that is not in the total does not make its rates look old. */
    const without = mountPage({
      sources: [sourceDto],
      inflows: [],
      expenses: [],
      assets: [{ ...bitcoin, countsInTotal: false }],
    });
    await flushPromises();
    expect(without.find('[data-testid="dash-rate-note"]').exists()).toBe(false);
  });

  it('leads the month plan with what is left, and says both figures under the rule', async () => {
    const w = mountPage({ sources: [sourceDto], inflows: [inflowDto], expenses: [expenseDto] });
    await flushPromises();
    const plan = w.get('[data-testid="dash-plan-rule"]');
    // 3000 net income, 1200 planned: 1800 left, and the caption says both figures.
    expect(norm(plan.text())).toContain('1 800,00');
    expect(norm(w.get('[data-testid="dash-plan-caption"]').text())).toContain('1 200');
    expect(plan.attributes('data-over')).toBe('false');
    // The bar is that same number: 1800 of 3000.
    const bar = plan.get('[role="progressbar"]');
    expect(bar.attributes('aria-label')).toBe('остаётся после трат');
    expect(bar.attributes('aria-valuenow')).toBe('60');
  });

  it('says so in words when the month plans to spend more than it brings', async () => {
    const w = mountPage({
      sources: [sourceDto],
      inflows: [],
      expenses: [
        expenseDto,
        {
          ...expenseDto,
          id: '12121212-1212-4121-8121-121212121212',
          name: 'Villa',
          amount: '3000',
        },
      ],
    });
    await flushPromises();
    const plan = w.get('[data-testid="dash-plan-rule"]');
    expect(plan.attributes('data-over')).toBe('true');
    expect(plan.text()).toContain('больше дохода');
  });

  it('groups what is coming by day and counts the charges it cannot place', async () => {
    const w = mountPage({
      sources: [sourceDto],
      inflows: [inflowDto],
      expenses: [expenseDto, undatedExpenseDto],
    });
    await flushPromises();
    expect(w.find('[data-testid="dash-upcoming-day-2026-09-25"]').exists()).toBe(true);
    expect(w.find('[data-testid="dash-upcoming-day-2026-10-05"]').exists()).toBe(true);
    expect(w.get('[data-testid="dash-upcoming-undated"]').text()).toContain('ещё 1');
  });

  it('keeps the list of what is next to four events until it is asked for more', async () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      ...expenseDto,
      id: `44444444-4444-4444-8444-4444444444${String(10 + i)}`,
      name: `Bill ${i}`,
    }));
    const w = mountPage({ sources: [sourceDto], inflows: [], expenses: many });
    await flushPromises();
    const events = () => w.findAll('[data-testid^="dash-upcoming-day-"] li').length;
    const few = events();
    expect(few).toBeLessThanOrEqual(6);
    await w.get('[data-testid="dash-upcoming-more"]').trigger('click');
    expect(events()).toBeGreaterThan(few);
  });

  it('says the numbers are missing instead of showing wrong ones when a list fails', async () => {
    const w = mountPage({ sources: [sourceDto], inflows: [], expenses: [] }, '/expenses');
    await flushPromises();
    expect(w.find('[data-testid="dash-error"]').exists()).toBe(true);
    // Everything here is derived from every list at once: one missing list makes the total a lie.
    expect(w.find('[data-testid="dash-plan-rule"]').exists()).toBe(false);
    // A failure a signed-in person can do something about: the screen offers the retry.
    expect(w.get('[data-testid="route-reload"]').text()).toBe(ru.dashboard.error.retry);
  });

  it('recovers when the retry succeeds', async () => {
    const w = mountPage({ sources: [sourceDto], inflows: [inflowDto], expenses: [] }, '/expenses');
    await flushPromises();
    expect(w.find('[data-testid="dash-error"]').exists()).toBe(true);

    failing = undefined;
    await w.get('[data-testid="route-reload"]').trigger('click');
    await flushPromises();

    expect(w.find('[data-testid="dash-error"]').exists()).toBe(false);
    expect(w.get('[data-testid="capital-total"]').text()).toContain('800');
  });

  it('offers one clearly named first account action without a close reminder', async () => {
    const w = mountPage({ sources: [], inflows: [], expenses: [], accounts: [] });
    await flushPromises();
    const actions = w.findAll('a[href="/accounts/new"]');
    expect(actions).toHaveLength(1);
    expect(actions[0]!.text()).toBe('Добавить первый счёт');
    expect(w.find('[data-testid="dash-close-reminder"]').exists()).toBe(false);
    w.unmount();
  });

  it('has a single first step before there is anything to show', async () => {
    rateRows = [{ ...rates[0], date: '2026-09-01' }];
    const w = mountPage({ sources: [], inflows: [], expenses: [], accounts: [] });
    await flushPromises();
    expect(w.get('[data-testid="dash-accounts-empty"] a').attributes('href')).toBe('/accounts/new');
    expect(
      w
        .find(
          '[data-slot="add-account-tile"], [data-testid="capital-total"], [data-testid="dash-rate-note"], a[href^="/plan"]',
        )
        .exists(),
    ).toBe(false);
    expect(w.find('[data-testid="home-hide-amounts"]').exists()).toBe(true);
    w.unmount();
  });

  it.each([
    { kind: 'history', data: { snapshots: [{ ...septemberLegacy, month: '2026-07' }] } },
    { kind: 'receipt', data: { inflows: [inflowDto] } },
    { kind: 'expense', data: { expenses: [expenseDto] } },
    { kind: 'budget', data: { budgets: [budget] } },
    { kind: 'asset', data: { assets: [{ ...bitcoin, currency: 'USD' }] } },
  ])('keeps the dashboard for a lone $kind without accounts', async ({ data }) => {
    const w = mountPage({ sources: [], inflows: [], expenses: [], accounts: [], ...data });
    await flushPromises();
    expect(w.find('[data-testid="capital-total"]').exists()).toBe(true);
    w.unmount();
  });

  it('does not call another account the first after archiving', async () => {
    const w = mountPage({
      sources: [],
      inflows: [],
      expenses: [],
      accounts: [{ ...account, archivedAt: '2026-09-02T00:00:00Z' }],
    });
    await flushPromises();
    expect(w.get('a[href="/accounts/new"]').text()).toBe('Добавить счёт');
    w.unmount();
  });

  it('keeps an existing plan on Home even before the first account', async () => {
    const w = mountPage({ sources: [sourceDto], inflows: [], expenses: [], accounts: [] });
    await flushPromises();
    expect(w.find('[data-testid="dash-plan-rule"]').exists()).toBe(true);
    expect(w.find('[data-testid="dash-rate-note"]').exists()).toBe(false);
    w.unmount();
  });

  it('says when a first income starts, and does not ask for one that is there', async () => {
    const waiting = { ...sourceDto, activeFrom: '2099-01-01' };
    const w = mountPage({ sources: [waiting], inflows: [], expenses: [] });
    await flushPromises();
    expect(w.find('[data-testid="dash-plan-empty"]').exists()).toBe(false);
    expect(w.get('[data-testid="dash-plan-rule"]').text().replace(/\s/g, ' ')).toBe(
      'Доход начнётся 1 января 2099, тогда появится и остаток',
    );
    w.unmount();
  });

  /*
   * Home has no data of its own, so "refresh" is every module it composes at
   * once: the test asserts the gesture reaches all of them rather than the one
   * list that happens to be on top.
   */
  it('reloads every list the screen is composed of, and asks for fresh rates', async () => {
    const w = mountPage({ sources: [sourceDto], inflows: [inflowDto], expenses: [expenseDto] });
    await flushPromises();
    paths.length = 0;
    toast.mockClear();

    const { PullToRefresh } = await import('@magermoney/ui');
    await (
      w.findComponent(PullToRefresh).vm as unknown as { refresh: () => Promise<void> }
    ).refresh();
    await flushPromises();

    expect(paths).toContain('/rates/refresh');
    expect(paths).toContain('/accounts');
    expect(paths).toContain('/expenses');
    expect(paths.some((p) => p.startsWith('/income-sources'))).toBe(true);
    expect(paths.some((p) => p.startsWith('/inflows'))).toBe(true);
    // The second tile is a closed month's: one closed on another device shows up too.
    expect(paths).toContain('/snapshots');
    expect(toast).not.toHaveBeenCalled();
  });
  /*
   * The skeleton promises that the numbers are on their way. These are the
   * cases where they are not — and the screen has to say which, because the
   * way out is different: wait for the connection, or fetch the rates again.
   */
  describe('when the numbers are not coming', () => {
    it('holds the skeleton while the rates are still on their way', async () => {
      inFlight = (path) => path.startsWith('/rates');
      const w = mountPage({ sources: [sourceDto], inflows: [inflowDto], expenses: [] });
      await settle();

      expect(w.find('[data-testid="dash-loading"]').exists()).toBe(true);
      expect(w.find('[data-testid="dash-offline"]').exists()).toBe(false);
      expect(w.find('[data-testid="dash-missing"]').exists()).toBe(false);
    });

    it('says it is offline instead of loading for ever when nothing was saved on the device', async () => {
      onlineManager.setOnline(false);
      unreachable = () => true;
      const w = mountPage({ sources: [], inflows: [], expenses: [] }, undefined, appClient());
      await settle();

      const offline = w.get('[data-testid="dash-offline"]');
      expect(offline.text()).toContain(ru.dashboard.offline.title);
      expect(offline.get('button').text()).toBe(ru.dashboard.offline.retry);
      expect(w.find('[data-testid="dash-loading"]').exists()).toBe(false);
    });

    /*
     * A cold start offline: the query client starts out believing it is
     * online — the browser fires no "offline" event on load — so the retry
     * goes out as well and fails. Nothing reached the API, so it is still the
     * connection the person has to hear about, not a broken home screen.
     */
    it('says it is offline on a cold start with no connection, not that home is broken', async () => {
      unreachable = () => true;
      const w = mountPage({ sources: [], inflows: [], expenses: [] }, undefined, appClient());
      await settle();

      expect(w.find('[data-testid="dash-offline"]').exists()).toBe(true);
      expect(w.find('[data-testid="dash-error"]').exists()).toBe(false);
      expect(w.find('[data-testid="dash-loading"]').exists()).toBe(false);
    });

    it('says it is offline when the rates never came, even though everything else did', async () => {
      onlineManager.setOnline(false);
      unreachable = (path) => path.startsWith('/rates');
      const w = mountPage(
        { sources: [sourceDto], inflows: [inflowDto], expenses: [] },
        undefined,
        appClient(),
      );
      await settle();

      expect(w.find('[data-testid="dash-offline"]').exists()).toBe(true);
      expect(w.find('[data-testid="dash-loading"]').exists()).toBe(false);
      expect(w.find('[data-testid="capital-total"]').exists()).toBe(false);
    });

    it('fills in by itself once the connection comes back', async () => {
      onlineManager.setOnline(false);
      unreachable = () => true;
      const w = mountPage(
        { sources: [sourceDto], inflows: [inflowDto], expenses: [] },
        undefined,
        appClient(),
      );
      await settle();
      expect(w.find('[data-testid="dash-offline"]').exists()).toBe(true);

      unreachable = () => false;
      onlineManager.setOnline(true);
      await settle();

      expect(w.find('[data-testid="dash-offline"]').exists()).toBe(false);
      expect(w.get('[data-testid="capital-total"]').text()).toContain('800');
    });

    /*
     * Online, every list answered, and still no total: the rates cannot price
     * the display currency. Waiting changes nothing here, so the screen offers
     * the one thing that might — fetching the rates again.
     */
    it('says the totals cannot be made when everything answered and the rates are unusable', async () => {
      connected = [];
      const w = mountPage({ sources: [sourceDto], inflows: [inflowDto], expenses: [] });
      await settle();

      const missing = w.get('[data-testid="dash-missing"]');
      expect(missing.text()).toContain(ru.dashboard.missing.title);
      expect(w.find('[data-testid="dash-loading"]').exists()).toBe(false);

      connected = currencies;
      paths.length = 0;
      await missing.get('button').trigger('click');
      await settle();

      expect(paths).toContain('/rates/refresh');
      expect(w.find('[data-testid="dash-missing"]').exists()).toBe(false);
      expect(w.get('[data-testid="capital-total"]').text()).toContain('800');
    });
  });

  /*
   * A text link on Home has no fill under it. It stands on the canvas beside a
   * heading or on the card of an empty block, so its colour is read straight
   * off that surface. Each is measured as the screen paints it, through the
   * design system's model, on every surface a link can land on: the brand
   * fill in that role read 4.40:1 on the light canvas and 2.71:1 on a dark
   * sheet.
   */
  describe('its text links', () => {
    it.each(formPlacements)('read at AA, in %s, on the %s', async (theme, surface) => {
      const w = mountPage({ sources: [], inflows: [], expenses: [] });
      await flushPromises();
      const links = [
        w.get('[data-testid="dash-accounts-all"]'),
        w.get('[data-testid="dash-payday-setup"]'),
        w.get('[data-testid="dash-plan-empty"] a'),
        w.get('[data-testid="dash-upcoming-empty"] a'),
      ];
      const under = surfaces(theme)[surface];

      /* Soft, so a red run names every link that fails rather than the first. */
      for (const link of links) {
        const ink = colourOf(link.classes(), theme, '', 'text');
        if (!ink) throw new Error(`"${link.text()}" sets no text colour`);
        expect
          .soft(contrast(paint([...under, ink]), paint(under)), link.text())
          .toBeGreaterThanOrEqual(4.5);
      }
    });
  });
});

describe('Home while amounts are hidden', () => {
  const EURO = '23232323-2323-4232-8232-232323232323';
  const UNRATED = '24242424-2424-4242-8242-242424242424';
  /** Everything a glance could tell apart: the size, more or less, the reason, the order, the plan. */
  const home = (usd: string, eur: string, then: string, net: string, rub = '0') => ({
    sources: [{ ...sourceDto, grossAmount: net, netMonthly: net }],
    inflows: [{ ...inflowDto, amount: net }, lastMonthInflowDto],
    expenses: [expenseDto],
    accounts: [
      { ...account, balance: usd },
      { ...account, id: EURO, name: 'Euro', currency: 'EUR', balance: eur },
      /* No rate for these, so the money in them can only be named. */
      { ...account, id: UNRATED, name: 'Roubles', currency: 'RUB', balance: rub },
    ],
    snapshots: [
      {
        ...octoberClosed,
        month: '2026-08',
        takenOn: '2026-09-02',
        balances: [
          { accountId: ACCOUNT, amount: then, currency: 'USD' },
          { accountId: EURO, amount: '100', currency: 'EUR' },
        ],
      },
    ],
  });
  const richer = home('80123.45', '100', '700', '3000');
  const poorer = home('7', '4321.09', '98765.4', '500');
  const others = {
    'nothing anywhere': home('0', '0', '0', '0'),
    'one currency run dry': home('80123.45', '0', '700', '3000', '5000'),
    'more owed than held': home('-900', '-90', '700', '3000'),
  };

  beforeEach(() => {
    stillClock(new Date('2026-09-17T09:00:00.000Z'));
    giveWidth();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function read(data: ReturnType<typeof home>, locale?: 'ru' | 'en') {
    const w = mountPage(data, undefined, undefined, locale);
    await flushPromises();
    await w.get('[data-testid="history-currencies"]').trigger('click');
    const now = page(w);
    await w.get('[data-testid="month-prev"]').trigger('click');
    await flushPromises();
    const before = page(w);
    w.unmount();
    return { now, before };
  }

  it('is one page whatever the amounts are, about now and about a month before', async () => {
    amountsSwitch(false);
    expect((await read(richer)).now).not.toBe((await read(poorer)).now);

    amountsSwitch(true);
    const a = await read(richer);
    const b = await read(poorer);
    expect(a.now).toContain('Изменение');
    expect(b.now).toBe(a.now);
    expect(b.before).toBe(a.before);
  });

  it.each(['ru', 'en'] as const)(
    'tells no nought and no debt from the rest (%s)',
    async (locale) => {
      amountsSwitch(true);
      const usual = await read(richer, locale);
      for (const [what, data] of Object.entries(others))
        expect(await read(data, locale), what).toEqual(usual);
    },
  );

  /* A month with nothing in it is a note less while amounts are shown: hidden, that would say the amount. */
  it.each([
    ['a closed month', richer.snapshots],
    ['no month closed', []],
  ])('does not tell what last month had, or that it had nothing (%s)', async (_, snapshots) => {
    const aMonth = (inflow: string | null, expense: object) => ({
      ...richer,
      snapshots,
      inflows: [
        richer.inflows[0]!,
        ...(inflow === null ? [] : [{ ...lastMonthInflowDto, amount: inflow }]),
      ],
      expenses: [{ ...expenseDto, ...expense }],
    });
    const lastMonths = {
      'other amounts': aMonth('4321.5', { amount: '77' }),
      'an income of nought': aMonth('0', {}),
      'no income': aMonth(null, {}),
      'a plan of nought': aMonth('1000', { amount: '0' }),
      'no plan yet': aMonth('1000', { activeFrom: '2026-09-01' }),
      neither: aMonth(null, { activeFrom: '2026-09-01' }),
    };
    const tiles = async (data: ReturnType<typeof aMonth>) => {
      const w = mountPage(data);
      await flushPromises();
      const all = page(w);
      const notes = w.findAll('[data-slot="stat-tile-note"]').map((note) => note.text());
      w.unmount();
      return { all, notes };
    };

    amountsSwitch(false);
    const shown = await tiles(aMonth('1000', {}));
    const blank = await tiles(lastMonths.neither);
    expect(shown.notes[0]).toContain('в августе');
    expect(blank.notes[0]).toBe('');

    amountsSwitch(true);
    const usual = await tiles(aMonth('1000', {}));
    for (const [what, data] of Object.entries(lastMonths))
      expect(await tiles(data), what).toEqual(usual);
    /* The line keeps its place while there is nothing to say, so hiding moves nothing. */
    expect(blank.notes).toHaveLength(usual.notes.length);
  });

  it('says which accounts have no balance and are not in the total, and nothing of it hidden', async () => {
    const unwritten = (...balances: (string | null)[]) => ({
      ...richer,
      accounts: balances.map((balance, i) => ({
        ...account,
        id: `2525252${i}-2525-4252-8252-252525252525`,
        name: `Account ${i}`,
        balance,
      })),
    });
    const note = async (data: ReturnType<typeof unwritten>) => {
      const w = mountPage(data);
      await flushPromises();
      const found = w.find('[data-testid="dash-unwritten"]');
      const said = found.exists() ? found.text() : null;
      const all = page(w);
      w.unmount();
      return { said, all };
    };

    amountsSwitch(false);
    expect((await note(unwritten('800', null))).said).toBe(
      'Без остатка: 1 счёт. Он не вошёл в сумму.',
    );
    /* A balance of nought was written, and an archived account is not in the total anyway. */
    expect((await note(unwritten('800', '0'))).said).toBeNull();
    const archived = unwritten('800', null);
    archived.accounts[1]!.archivedAt = '2026-09-01T00:00:00.000Z' as never;
    expect((await note(archived)).said).toBeNull();

    amountsSwitch(true);
    const usual = await note(unwritten('800', '55'));
    expect(await note(unwritten('800', null))).toEqual(usual);
  });

  it('takes back what it had said aloud, the bars and the shares in the same render', async () => {
    const hidden = amountsSwitch(false);
    const w = mountPage(richer);
    await flushPromises();
    await w.get('[data-testid="history-currencies"]').trigger('click');
    await w.get('[data-testid="month-prev"]').trigger('click');
    await flushPromises();
    expect(w.get('[data-testid="month-steps-said"]').text()).toMatch(/\d/);
    expect(w.findAll('input[type="range"]')).toHaveLength(1);

    hidden.value = true;
    await flushPromises();
    expect(w.get('[data-testid="month-steps-said"]').text()).toBe('');
    expect(w.findAll('input[type="range"]')).toHaveLength(0);
    expect(w.get('[data-testid="history-currencies"]').text()).not.toContain('%');
    await w.get('[data-testid="month-next"]').trigger('click');
    await flushPromises();
    expect(w.get('[data-testid="month-steps-said"]').text()).toBe('Сентябрь 2026. Сумма скрыта');
    /* Now has two reasons to show; only their tracks are there. */
    expect(w.findAll('[data-testid^="reason-"]')).toHaveLength(2);
    expect(w.findAll('[data-slot="reason-bar"]')).toHaveLength(0);
    w.unmount();
  });

  it('does not say that there is a debt', async () => {
    const hidden = amountsSwitch(false);
    const w = mountPage(home('800', '-90', '700', '3000'));
    await flushPromises();
    expect(w.get('[data-testid="dash-owed"]').text()).toContain('Долг');
    hidden.value = true;
    await flushPromises();
    expect(w.text().toLowerCase()).not.toContain('долг');
    w.unmount();
  });
});
