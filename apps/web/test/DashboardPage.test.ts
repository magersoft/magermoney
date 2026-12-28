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
import { amountsSwitch, giveWidth, page, stillClock, settled } from './fixtures/hidden-amounts.js';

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
  balanceRecordedAt: '2026-09-17T08:00:00.000Z',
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
/** A source paid in euros, so the plan needs their rate. */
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
/** No billing day: the calendar cannot place it, so it is only ever a count. */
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
    transfers?: unknown[];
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
    if (path.startsWith('/rates')) return json(rateRows);
    if (path === '/accounts') return json(data.accounts ?? [account]);
    if (path.startsWith('/income-sources')) return json(data.sources);
    if (path.startsWith('/inflows')) return json(data.inflows);
    if (path === '/expenses') return json(data.expenses);
    if (path === '/budgets') return json(data.budgets ?? []);
    if (path === '/assets') return json(data.assets ?? []);
    if (path === '/snapshots') return json(data.snapshots ?? []);
    if (path.startsWith('/transfers')) return json(data.transfers ?? []);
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
      { path: '/assets/:id/edit', name: 'asset-edit', component: blank },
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

  /** August, closed on 10 September with 1000 USD on the account. */
  const augustClosed = {
    ...octoberClosed,
    month: '2026-08',
    takenOn: '2026-09-10',
    balances: [{ accountId: ACCOUNT, amount: '1000', currency: 'USD' }],
    rates: [],
  };
  const groceries = { ...budget, currency: 'USD', monthlyLimit: '310', activeFrom: '2026-01-01' };
  const rent = { ...expenseDto, amount: '500', currency: 'USD', billingDay: 2 };
  /** Everything a fact needs: 1000 at the close, 800 now, 810 planned with 500 of rent ahead. */
  const month = {
    sources: [],
    inflows: [],
    expenses: [rent],
    budgets: [groceries],
    snapshots: [augustClosed],
  };
  /** The same with 50 gone: slower than the plan goes. */
  const kept = { ...month, accounts: [{ ...account, balance: '950' }] };
  const at = (w: ReturnType<typeof mountPage>, id: string) =>
    norm(w.get(`[data-testid="${id}"]`).text());
  const open = async (data: Parameters<typeof mountPage>[0]) => {
    const w = mountPage(data);
    await flushPromises();
    return w;
  };

  describe('the vessel', () => {
    it('says what is free of the plan, until when and by which balances', async () => {
      const w = await open(kept);
      const card = w.get('[data-testid="dash-vessel"]');
      expect(card.attributes('data-state')).toBe('ok');
      expect(at(w, 'capital-total')).toContain('950,00');
      expect(norm(card.get('h2').text())).toBe('Свободно до 10 октября');
      /* 810 planned, 50 gone, 500 of rent ahead. */
      expect(at(w, 'vessel-headline')).toContain('260,00');
      expect(at(w, 'vessel-as-of')).toBe('По остаткам на 17 сентября');
      expect(at(w, 'vessel-state')).toBe('В плане');
      expect(at(w, 'vessel-gone')).toContain('50,00');
      expect(at(w, 'vessel-charges')).toContain('500,00');
      expect(at(w, 'vessel-plan')).toContain('810,00');
      expect(at(w, 'vessel-pace')).toMatch(/^7-й день из 30\.\s+Ушло на .*22,33/);
      expect(w.find('[data-testid="vessel-action"]').exists()).toBe(false);
    });

    it('tells an exceeded plan in words, a picture and what is missing', async () => {
      const w = await open({ ...month, accounts: [{ ...account, balance: '600' }] });
      expect(w.get('[data-testid="dash-vessel"]').attributes('data-state')).toBe('over');
      expect(norm(w.get('[data-testid="dash-vessel"] h2').text())).toBe('Не хватает до 10 октября');
      expect(at(w, 'vessel-state')).toBe('План превышен');
      expect(w.find('[data-testid="vessel-state"] svg').exists()).toBe(true);
      /* The figure itself stays ink: the colour of an expense is not the colour of this. */
      expect(w.get('[data-testid="vessel-headline"]').html()).not.toMatch(
        /text-(outflow|negative)/,
      );
    });

    it('takes the smaller of the plan and the money, and says why', async () => {
      const w = await open({
        ...month,
        budgets: [{ ...groceries, monthlyLimit: '2000' }],
        accounts: [{ ...account, balance: '600' }],
        snapshots: [
          { ...augustClosed, balances: [{ ...augustClosed.balances[0]!, amount: '650' }] },
        ],
      });
      expect(w.get('[data-testid="dash-vessel"]').attributes('data-state')).toBe('tight');
      expect(at(w, 'vessel-headline')).toContain('100,00');
      expect(at(w, 'vessel-left')).toContain('Осталось по плану');
      expect(at(w, 'vessel-pace')).toContain('На счетах меньше, чем осталось по плану');
    });

    it('says it is the charges the money is short of', async () => {
      const w = await open({
        ...month,
        accounts: [{ ...account, balance: '400' }],
        snapshots: [
          { ...augustClosed, balances: [{ ...augustClosed.balances[0]!, amount: '450' }] },
        ],
      });
      expect(norm(w.get('[data-testid="dash-vessel"] h2').text())).toBe(
        'Не хватает на списания до 10 октября',
      );
      expect(at(w, 'vessel-state')).toBe('Мало на счетах');
    });

    it('says a yearly payment makes the plan larger than usual', async () => {
      const yearly = {
        ...rent,
        id: SRC,
        name: 'Insurance',
        period: 'yearly',
        amount: '120',
        billingMonth: 10,
        billingDay: 3,
      };
      const w = await open({ ...month, expenses: [rent, yearly] });
      expect(at(w, 'vessel-yearly')).toMatch(
        /^План больше обычного: в нём годовые платежи, .*120,00/,
      );
    });

    it('goes to the calendar from the charges', async () => {
      const w = await open(month);
      const scroll = vi.fn();
      Element.prototype.scrollIntoView = scroll;
      await w.get('[data-testid="vessel-charges"] button').trigger('click');
      expect(scroll).toHaveBeenCalled();
    });
  });

  describe('the vessel without a fact', () => {
    const reason = (w: ReturnType<typeof mountPage>) =>
      w.get('[data-testid="dash-vessel"]').attributes('data-reason');

    it('asks for the first close, on the button that names the month', async () => {
      const w = await open({ ...month, sources: [sourceDto], inflows: [], snapshots: [] });
      expect(reason(w)).toBe('no-close');
      expect(at(w, 'vessel-state')).toBe('План, без факта');
      expect(norm(w.get('[data-testid="dash-vessel"] h2').text())).toBe(
        'Свободно по плану на месяц',
      );
      expect(at(w, 'vessel-headline')).toContain('310,00');
      const action = w.get('[data-testid="vessel-action"]');
      expect(action.text()).toContain('Закрыть август');
      expect(action.text()).toContain('Ждём: Job');
      expect(action.attributes('href')).toBe('/close');
      /* Asked for once. */
      expect(w.find('[data-testid="dash-close-reminder"]').exists()).toBe(false);
      expect(w.find('[data-testid="vessel-gone"]').exists()).toBe(false);
    });

    it('asks for the balances when they are a month old, and not twice', async () => {
      const w = await open({
        ...month,
        accounts: [{ ...account, balanceRecordedAt: '2026-08-18T08:00:00.000Z' }],
      });
      expect(reason(w)).toBe('old-balances');
      expect(at(w, 'vessel-as-of')).toBe('Сколько ушло, неизвестно: остаткам 30 дней');
      expect(at(w, 'vessel-action')).toContain('Обновить остатки');
      expect(w.find('[data-testid="old-balances"]').exists()).toBe(false);
    });

    it('asks for the pay that was due and not written down', async () => {
      const w = await open({ ...month, sources: [{ ...sourceDto, payDays: [15] }] });
      expect(reason(w)).toBe('missing-inflow');
      expect(at(w, 'vessel-as-of')).toContain('Job');
      expect(at(w, 'vessel-action')).toContain('Записать поступление');
      const { InflowSheet } = await import('../src/modules/income/index.js');
      expect(w.getComponent(InflowSheet).props()).toMatchObject({ open: false, sourceId: SRC });
      await w.get('[data-testid="vessel-action"]').trigger('click');
      expect(w.getComponent(InflowSheet).props('open')).toBe(true);
    });

    it('asks for the inflow when there is more money than was written down', async () => {
      const w = await open({ ...month, accounts: [{ ...account, balance: '5000' }] });
      expect(reason(w)).toBe('more-money');
      expect(at(w, 'vessel-action')).toContain('Записать поступление');
    });

    it('is not held back by months or transfers that failed, and offers to ask again', async () => {
      const w = mountPage(kept, '/transfers');
      await flushPromises();
      expect(reason(w)).toBe('not-loaded');
      failing = undefined;
      await w.get('[data-testid="vessel-action"]').trigger('click');
      await settle();
      expect(w.get('[data-testid="dash-vessel"]').attributes('data-state')).toBe('ok');
    });

    it('is empty without a plan, and leads to one', async () => {
      const w = await open({ sources: [], inflows: [], expenses: [] });
      expect(w.get('[data-testid="dash-vessel"]').attributes('data-state')).toBe('no-plan');
      expect(w.get('[data-testid="vessel-action"]').attributes('href')).toBe('/plan?tab=expenses');
    });
  });

  it('says what was put aside since the close and what the rates did', async () => {
    const w = await open(month);
    expect(at(w, 'dash-since')).toMatch(/^с 10 сентября ?Отложено .*200,00.*Курсы/);
  });

  it('says one change where the two cannot be told apart, and nothing before the first close', async () => {
    const legacy = await open({
      ...month,
      snapshots: [{ ...septemberLegacy, month: '2026-08', takenOn: null }],
    });
    expect(at(legacy, 'dash-since')).toMatch(/^с конца августа ?Изменение .*9 200,00/);
    const none = await open({ ...month, snapshots: [] });
    expect(none.find('[data-testid="dash-since"]').exists()).toBe(false);
  });

  describe('the calendar', () => {
    it('counts the days to the pay and shows what falls on a day', async () => {
      const w = await open({ ...month, sources: [sourceDto] });
      expect(at(w, 'dash-days')).toBe('До зарплаты 8 дней');
      expect(at(w, 'dash-payday')).toContain('+$1 500,00');
      expect(at(w, 'dash-day')).toMatch(/^25 сентября ?Job.*\+\$1 500,00/);
      const second = w.get('[data-testid="dash-day-2026-10-02"]');
      expect(norm(second.attributes('aria-label')!)).toBe('2 октября, Rent');
      await second.trigger('click');
      expect(second.attributes('aria-pressed')).toBe('true');
      expect(at(w, 'dash-day')).toMatch(/^2 октября ?Rent.*−\$500,00/);
    });

    it('asks for a pay day, and for the day of the charges it cannot place', async () => {
      const w = await open({ ...month, expenses: [rent, undatedExpenseDto] });
      expect(w.get('[data-testid="dash-payday-setup"]').attributes('href')).toBe(
        '/plan?tab=income',
      );
      const undated = w.get('[data-testid="dash-upcoming-undated"]');
      expect(undated.text()).toContain('1 расход без дня списания');
      expect(undated.attributes('href')).toBe('/plan?tab=expenses');
    });
  });

  describe('what the months put aside', () => {
    const sheetMonth = (name: string, usd: string, n: number) => ({
      ...septemberLegacy,
      id: `c000000${n}-0000-4000-8000-000000000000`,
      month: name,
      takenOn: null,
      totals: [
        { currency: 'USD', amount: usd },
        { currency: 'EUR', amount: '0' },
        { currency: 'RUB', amount: '0' },
      ],
    });
    it('shows the last month and any other that is chosen', async () => {
      const w = await open({
        ...month,
        snapshots: [
          sheetMonth('2026-06', '8000', 1),
          sheetMonth('2026-07', '9000', 2),
          sheetMonth('2026-08', '8500', 3),
        ],
      });
      const block = w.get('[data-testid="dash-saved"]');
      expect(block.get('h2').text()).toBe('Изменение за август');
      expect(at(w, 'dash-saved-amount')).toContain('−$500,00');
      await block.get('button[aria-label="Изменение за июль"]').trigger('click');
      expect(at(w, 'dash-saved-amount')).toContain('+$1 000,00');
      expect(w.get('[data-testid="dash-results"]').attributes('href')).toBe('/goals?tab=results');
    });

    it('says what will be there while no month is closed', async () => {
      const w = await open({ ...month, snapshots: [] });
      expect(at(w, 'dash-saved-none')).toContain('первым закрытым месяцем');
      expect(w.find('[data-testid="dash-results"]').exists()).toBe(false);
    });
  });

  describe('where the money is', () => {
    const euro = {
      ...account,
      id: '32323232-3232-4232-8232-323232323232',
      name: 'Euro',
      currency: 'EUR',
      balance: '1000',
      isPinned: false,
      sortOrder: 1,
    };
    const rows = (w: ReturnType<typeof mountPage>) =>
      w.findAll('[data-testid="dash-account-rows"] a').map((a) => norm(a.text()));

    it('lists the starred accounts, and those of the currency that is opened', async () => {
      const w = await open({ ...month, accounts: [account, euro] });
      expect(at(w, 'dash-currency-EUR')).toContain('60 %');
      expect(at(w, 'dash-currency-USD')).toContain('40 %');
      expect(rows(w)).toHaveLength(1);
      expect(rows(w)[0]).toContain('Card');
      const tile = w.get('[data-testid="dash-currency-EUR"]');
      await tile.trigger('click');
      expect(tile.attributes('aria-expanded')).toBe('true');
      expect(rows(w)[0]).toContain('Euro');
      await tile.trigger('click');
      expect(rows(w)[0]).toContain('Card');
    });

    it('lists them all without a star while they are few, and none when they are many', async () => {
      const plain = (n: number) =>
        Array.from({ length: n }, (_, i) => ({
          ...account,
          id: `4444444${i}-4444-4444-8444-444444444444`,
          name: `Account ${i}`,
          isPinned: false,
          sortOrder: i,
        }));
      expect(rows(await open({ ...month, accounts: plain(3) }))).toHaveLength(3);
      expect(rows(await open({ ...month, accounts: plain(4) }))).toHaveLength(0);
    });

    it('names a debt as one, not as nought per cent of the money', async () => {
      const w = await open({ ...month, accounts: [account, { ...euro, balance: '-90' }] });
      expect(at(w, 'dash-currency-EUR')).toContain('долг');
    });
  });

  describe('the close reminder', () => {
    const reminder = (w: ReturnType<typeof mountPage>) =>
      w.find('[data-testid="dash-close-reminder"]');
    const before = (a: Element, b: Element) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

    it('waits for its pay after the vessel, where nothing else asks for the close', async () => {
      const w = await open({ sources: [sourceDto], inflows: [], expenses: [] });
      expect(norm(reminder(w).text())).toContain('Август не закрыт · ждём: Job');
      expect(reminder(w).attributes('href')).toBe('/close');
      expect(before(w.get('[data-testid="dash-vessel"]').element, reminder(w).element)).toBe(true);
    });

    it('stands before the vessel once August can be closed', async () => {
      const w = await open({ sources: [sourceDto], inflows: [inflowDto], expenses: [] });
      expect(reminder(w).text()).toContain('Можно закрыть август');
      expect(w.findAll('[data-testid="dash-close-reminder"]')).toHaveLength(1);
      expect(before(reminder(w).element, w.get('[data-testid="dash-vessel"]').element)).toBe(true);
    });

    it('says nothing while the income sources are on their way, rather than "can close"', async () => {
      inFlight = (path) => path.startsWith('/income-sources');
      const w = await open({ sources: [sourceDto], inflows: [], expenses: [] });
      expect(w.find('[data-testid="dash-loading"]').exists()).toBe(true);
      expect(reminder(w).exists()).toBe(false);
    });

    it('is not there when August is closed, or with no account to close a month with', async () => {
      const closed = await open({
        sources: [sourceDto],
        inflows: [],
        expenses: [],
        snapshots: [{ ...septemberLegacy, month: '2026-08' }],
      });
      expect(closed.find('[data-testid="dash-vessel"]').exists()).toBe(true);
      expect(reminder(closed).exists()).toBe(false);
      const none = await open({
        sources: [sourceDto],
        inflows: [],
        expenses: [],
        accounts: [{ ...account, archivedAt: '2026-06-01T00:00:00.000Z' }],
      });
      expect(none.find('[data-testid="dash-vessel"]').exists()).toBe(true);
      expect(reminder(none).exists()).toBe(false);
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

  it('says the numbers are missing instead of showing wrong ones when a list fails', async () => {
    const w = mountPage({ sources: [sourceDto], inflows: [], expenses: [] }, '/expenses');
    await flushPromises();
    expect(w.find('[data-testid="dash-error"]').exists()).toBe(true);
    // Everything here is derived from every list at once: one missing list makes the total a lie.
    expect(w.find('[data-testid="dash-vessel"]').exists()).toBe(false);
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
    expect(w.find('[data-testid="dash-payday"]').exists()).toBe(true);
    expect(w.find('[data-testid="dash-rate-note"]').exists()).toBe(false);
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
    // What has gone is told from the close: one made on another device shows up too.
    expect(paths).toContain('/snapshots');
    expect(paths.some((p) => p.startsWith('/transfers'))).toBe(true);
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
      const w = mountPage({ sources: [], inflows: [], expenses: [], snapshots: [septemberLegacy] });
      await flushPromises();
      const links = [
        w.get('[data-testid="dash-accounts-all"]'),
        w.get('[data-testid="dash-upcoming-undated"]'),
        w.get('[data-testid="dash-results"]'),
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
  const home = (usd: string, eur: string, then: string, plan = '1000', rub = '0') => ({
    sources: [{ ...sourceDto, payDays: [5, 25] }],
    inflows: [],
    expenses: [{ ...expenseDto, amount: plan, billingDay: 20 }],
    budgets: [{ ...budget, currency: 'USD', monthlyLimit: plan, activeFrom: '2026-01-01' }],
    accounts: [
      { ...account, balance: usd },
      { ...account, id: EURO, name: 'Euro', currency: 'EUR', balance: eur },
      /* No rate for these, so the money in them can only be named. */
      { ...account, id: UNRATED, name: 'Roubles', currency: 'RUB', balance: rub },
    ],
    snapshots: [
      {
        ...octoberClosed,
        month: '2026-07',
        takenOn: '2026-08-12',
        balances: [{ accountId: ACCOUNT, amount: '500', currency: 'USD' }],
      },
      {
        ...octoberClosed,
        month: '2026-08',
        takenOn: '2026-09-10',
        balances: [
          { accountId: ACCOUNT, amount: then, currency: 'USD' },
          { accountId: EURO, amount: '100', currency: 'EUR' },
          { accountId: UNRATED, amount: '0', currency: 'RUB' },
        ],
      },
    ],
  });
  const usual = home('8000', '100', '8100');
  const others = {
    'a plan exceeded': home('3000', '100', '8100'),
    'more gone than the pace of the plan': home('7900', '10', '8600'),
    'less money than the plan': home('2000', '100', '2100', '1500'),
    'not enough for the charges': home('90', '0', '100', '1500'),
    'more money than was written down': home('900.45', '4321.09', '700'),
    'nothing anywhere': home('0', '0', '0'),
    'one currency run dry': home('8000', '0', '8100'),
    'more owed than held': home('-900', '-90', '700'),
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
    const state = w.get('[data-testid="dash-vessel"]').attributes('data-state');
    const first = page(w);
    await w.get('[data-testid="dash-currency-EUR"]').trigger('click');
    await w.get('[data-testid="dash-day-2026-09-20"]').trigger('click');
    const pressed = page(w);
    w.unmount();
    return { state, first, pressed };
  }

  it('tells the states apart while amounts are shown, or the next test proves nothing', async () => {
    amountsSwitch(false);
    const states = [];
    for (const data of [usual, ...Object.values(others)]) states.push((await read(data)).state);
    expect(states.slice(0, 6)).toEqual(['ok', 'over', 'near', 'tight', 'short', 'plan']);
  });

  it.each(['ru', 'en'] as const)('is one page whatever the amounts are (%s)', async (locale) => {
    amountsSwitch(true);
    const hidden = await read(usual, locale);
    expect(hidden.state).toBe('hidden');
    for (const [what, data] of Object.entries(others))
      expect(await read(data, locale), what).toEqual(hidden);
  });

  it('gives neither the level, nor the colour, nor the pace, nor a share', async () => {
    amountsSwitch(true);
    const w = mountPage(others['a plan exceeded']);
    await flushPromises();
    const card = w.get('[data-testid="dash-vessel"]');
    expect(norm(card.text())).toContain('Темп виден, когда суммы открыты');
    expect(card.html()).not.toMatch(/water-(ok|near|over)|state-(ok|near|over)|vessel-hatch/);
    expect(w.text()).not.toMatch(/\d\s?%/);
    w.unmount();
  });

  it('says which accounts have no balance and are not in the total, and nothing of it hidden', async () => {
    const unwritten = (...balances: (string | null)[]) => ({
      ...usual,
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
    expect(await note(unwritten('800', null))).toEqual(await note(unwritten('800', '55')));
  });

  it('takes it all back in the same render', async () => {
    const hidden = amountsSwitch(false);
    const w = mountPage(others['more owed than held']);
    await flushPromises();
    expect(w.get('[data-testid="dash-owed"]').text()).toContain('Долг');
    hidden.value = true;
    await flushPromises();
    expect(w.text().toLowerCase()).not.toContain('долг');
    const fresh = mountPage(usual);
    /* A block that fades in lands a frame later. */
    await settled();
    await settled();
    expect(page(w)).toBe(page(fresh));
    w.unmount();
  });
});
