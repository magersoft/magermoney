import { leaks } from '@magermoney/ui/test/leaks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin, onlineManager } from '@tanstack/vue-query';
import { nextTick } from 'vue';
import { createPinia } from 'pinia';
import { createI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter } from 'vue-router';
import { colourOf, contrast, formPlacements, paint, surfaces } from '@magermoney/ui/test/paint';
import { CurrencyRegistry, Money } from '@magermoney/domain';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';
import { ruPlural } from '../src/app/i18n.js';
import { defaultQueryOptions } from '../src/app/query.js';
import { API_KEY, OWNER_KEY } from '../src/shared/api/use-api.js';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import { keepToday } from '../src/shared/dates/today.js';
import { UNSAVED_KEY } from '../src/shared/api/unsaved-writes.js';
import { pendingId, rememberSentId } from '../src/shared/api/pending-ids.js';
import { CREATE_SPEND_KEY } from '../src/modules/spends/offline.js';
import { showsOldNumbers } from '../src/shared/query/old-numbers.js';
import { useSessionStore } from '../src/modules/auth/infrastructure/session-store.js';
import * as dashboard from '../src/modules/dashboard/application/build-dashboard.js';
import type { DashboardInput } from '../src/modules/dashboard/application/build-dashboard.js';
import DashboardPage from '../src/modules/dashboard/ui/DashboardPage.vue';
import { budget, octoberClosed, septemberLegacy } from './fixtures/snapshots.js';
import { amountsSwitch, giveWidth, page, stillClock, settled } from './fixtures/hidden-amounts.js';

/* A Home left mounted redraws with every day a later test sets, and all of them did. */
enableAutoUnmount(afterEach);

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
  hasSpends: false,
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
/** Paths the server says it does not have. */
let refusing: (path: string) => boolean = () => false;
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
    journal?: unknown[];
    /** The pages of `/spends`, by the cursor each is asked for with; the first by none. */
    spends?: Record<string, { items: unknown[]; next: string | null }>;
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
    if (refusing(path)) return new Response('{}', { status: 404 });
    if (inFlight(path)) return new Promise<Response>(() => {});
    if (failing && path.startsWith(failing)) return new Response('boom', { status: 500 });
    if (path === '/rates/refresh')
      return json({ stored: 2, refreshed: true, refreshedAt: '2026-09-20T09:00:00.000Z' });
    if (path === '/me') return profileAnswer();
    if (path === '/me/currencies') return json(connected);
    if (path.startsWith('/rates')) return json(rateRows);
    if (path === '/accounts') return json(data.accounts ?? [account]);
    if (path.startsWith(`/accounts/${ACCOUNT}/balances`)) return json(data.journal ?? []);
    if (path.startsWith('/income-sources')) return json(data.sources);
    if (path.startsWith('/inflows')) return json(data.inflows);
    if (path === '/expenses') return json(data.expenses);
    if (path === '/budgets') return json(data.budgets ?? []);
    if (path === '/assets') return json(data.assets ?? []);
    if (path === '/snapshots') return json(data.snapshots ?? []);
    if (path.startsWith('/transfers')) return json(data.transfers ?? []);
    if (path.startsWith('/spends')) {
      const before = new URLSearchParams(path.split('?')[1]).get('before') ?? '';
      return data.spends ? json(data.spends[before]) : new Response('{}', { status: 404 });
    }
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
      provide: {
        [API_KEY as unknown as string]: { fetch },
        [OWNER_KEY as unknown as string]: () => profile.id,
      },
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
    refusing = () => false;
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
    takenAt: '2026-09-10T12:00:00.000Z',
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

  const settings = '[data-testid="payday-settings"]';
  const dot = '[data-testid="payday-dot"]';
  const openPaydays = async (w: ReturnType<typeof mountPage>) => {
    await w.get(settings).trigger('click');
    await flushPromises();
    return new DOMWrapper(document.querySelector<HTMLElement>('[data-testid="paydays-sheet"]')!);
  };
  const selectNext = async (panel: DOMWrapper<HTMLElement>, day: string) => {
    await panel.get('[data-testid="next-payday"] select').setValue(day);
    await flushPromises();
  };

  it('only offers the pencil on Home and lists every personal schedule in its sheet', async () => {
    const w = await open({
      ...month,
      sources: [
        sourceDto,
        { ...euroSourceDto, payDays: [20] },
        { ...sourceDto, id: ACCOUNT, name: 'Other', separate: true, isPrimary: false },
        { ...euroSourceDto, id: profile.id, name: 'No days' },
      ],
    });
    await w.get('[data-testid="dash-day-2026-09-20"]').trigger('click');
    expect(w.get(settings).attributes('aria-label')).toBe('Настроить выплаты');
    expect(w.get(settings).text()).toBe('');
    expect(w.find('[data-testid="next-payday"]').exists()).toBe(false);
    expect(w.find('[data-testid="payday-mark"]').exists()).toBe(false);
    expect(w.find('[data-testid="payday-primary"]').exists()).toBe(false);
    expect(document.querySelector('[data-testid="paydays-sheet"]')).toBeNull();
    const panel = await openPaydays(w);
    expect(panel.get('[data-slot="sheet-title"]').text()).toBe('Выплаты');
    expect(panel.findAll('a').map((link) => link.attributes('href'))).toEqual([
      '/plan/income/' + SRC,
      '/plan/income/' + euroSourceDto.id,
    ]);
    expect(panel.findAll('select').map((el) => el.element.value)).toEqual([
      '2026-09-25',
      '2026-09-20',
    ]);
    expect(panel.text()).toContain('Следующая выплата');
    expect(panel.text()).not.toContain('уже получена');
    expect(panel.find('[data-testid="payday-record"]').exists()).toBe(false);
  });
  it('offers the path to income even without schedules', async () => {
    const w = await open(month);
    const panel = await openPaydays(w);
    expect(panel.get('a').attributes('href')).toBe('/plan?tab=income');
    expect(panel.find('select').exists()).toBe(false);
    expect(w.find(dot).exists()).toBe(false);
  });
  it('keeps the saved date when a hidden selection stops for permission', async () => {
    const ask = vi.fn();
    const hidden = amountsSwitch(true, ask);
    try {
      const w = await open({ ...month, sources: [sourceDto] });
      const panel = await openPaydays(w);
      await selectNext(panel, '2026-10-10');
      expect(ask).toHaveBeenCalledOnce();
      expect(panel.get('select').element.value).toBe('2026-09-25');
      expect(panel.find('[data-testid="payday-record"]').exists()).toBe(false);
    } finally {
      hidden.value = false;
    }
  });
  it('describes a missing payment only on the pencil when the vessel is silent', async () => {
    const w = await open({
      ...month,
      snapshots: [],
      sources: [{ ...sourceDto, payDays: [15, 25] }],
    });
    const note = w.get(dot);
    expect(w.get(settings).attributes('aria-describedby')).toBe(note.attributes('id'));
    expect(note.text()).toBe('Есть выплата без записи о поступлении');
    expect(w.text()).not.toContain('Деньги пришли?');
    const panel = await openPaydays(w);
    expect(panel.find('[data-testid="payday-record"]').exists()).toBe(false);
  });
  it('does not disclose a missing payment while amounts are hidden', async () => {
    const hidden = amountsSwitch(true, vi.fn());
    try {
      const w = await open({ ...month, snapshots: [], sources: [{ ...sourceDto, payDays: [15] }] });
      expect(w.find(dot).exists()).toBe(false);
      expect(w.get(settings).attributes('aria-describedby')).toBeUndefined();
      hidden.value = false;
      await flushPromises();
      expect(w.find(dot).exists()).toBe(true);
    } finally {
      hidden.value = false;
    }
  });
  it('signals a second missing source even when the vessel names the first', async () => {
    // The balance already includes one pay day, but predates the other.
    const w = await open({
      ...month,
      accounts: [{ ...account, balanceRecordedAt: '2026-09-14T08:00:00.000Z' }],
      sources: [
        { ...sourceDto, payDays: [12], defaultAccountId: ACCOUNT },
        { ...euroSourceDto, payDays: [16], defaultAccountId: ACCOUNT },
      ],
    });
    expect(at(w, 'vessel-as-of')).toContain('Job');
    expect(at(w, 'vessel-as-of')).not.toContain('Freelance');
    expect(w.get(dot).text()).toContain('Есть выплата');
  });
  it('does not signal a future confirmation or a payment on the closing day', async () => {
    const w = await open({ ...month, sources: [sourceDto] });
    expect(w.find(dot).exists()).toBe(false);
    const panel = await openPaydays(w);
    await selectNext(panel, '2026-10-10');
    expect(panel.get('[data-testid="payday-included"]').text()).toBe('Она уже входит в записанное');
  });
  it('waits for the close before signalling a gap', async () => {
    const w = mountPage(
      { ...month, sources: [{ ...sourceDto, payDays: [15] }] },
      '/snapshots',
      appClient(),
    );
    await settle();
    expect(w.get(settings).attributes('aria-describedby')).toBeUndefined();
    expect(w.find(dot).exists()).toBe(false);
    const panel = await openPaydays(w);
    expect(panel.get('select').attributes('disabled')).toBeDefined();
    await settle();
    expect(w.get(settings).attributes('aria-expanded')).toBe('true');
  });
  it('closes the sheet on the way to a source', async () => {
    const w = await open({ ...month, sources: [sourceDto] });
    const panel = await openPaydays(w);
    await panel.get('a').trigger('click');
    await flushPromises();
    expect(w.get(settings).attributes('aria-expanded')).toBe('false');
  });
  it('offers the end of the schedule after the only remaining payment', async () => {
    const w = await open({ ...month, sources: [{ ...sourceDto, activeTo: '2026-09-25' }] });
    const panel = await openPaydays(w);
    expect(panel.findAll('option').map((o) => norm(o.text()))).toEqual([
      '25 сентября',
      'Ближайших выплат нет',
    ]);
    await selectNext(panel, 'end');
    expect(panel.get('[data-testid="payday-choice"]').text()).toContain('Ближайших выплат нет');
  });
  it('explains why the marked final payment leaves no choice', async () => {
    const w = await open({
      ...month,
      sources: [{ ...sourceDto, activeTo: '2026-09-25', paidThrough: '2026-09-25' }],
    });
    const panel = await openPaydays(w);
    expect(panel.text()).toContain('Ближайших выплат нет');
    expect(panel.find('select').exists()).toBe(false);
  });
  it('keeps undo on Home when the marked day has no calendar event', async () => {
    const w = await open({ ...month, sources: [{ ...sourceDto, paidThrough: '2026-09-25' }] });
    expect(w.find('[data-testid="payday-undo"]').exists()).toBe(false);
    const panel = await openPaydays(w);
    expect(panel.get('[data-testid="payday-undo"]').text()).toBe('Отменить отметку');
  });
  it('opens the picker from the sheet and keeps a missing receipt unresolved until a decision', async () => {
    const w = await open({
      ...month,
      sources: [{ ...sourceDto, version: 'v1', payDays: [15, 25] }],
      expenses: [{ ...rent, billingDay: 18 }],
    });
    expect(at(w, 'dash-day')).toContain('Rent');
    const panel = await openPaydays(w);
    await selectNext(panel, '2026-10-15');
    await flushPromises();
    expect(panel.get('[data-testid="payday-absent"]').text()).toBe('Этой выплаты не было');
    expect(w.find('[data-testid="vessel-gone"]').exists()).toBe(false);
    expect(w.find('[data-testid="payday-undo"]').exists()).toBe(false);
    await panel.get('[data-testid="payday-record"]').trigger('click');
    await flushPromises();
    expect(document.querySelector('[data-testid="inflow-date"] input')).toHaveProperty(
      'value',
      '2026-09-15',
    );
    expect(document.querySelector('[data-testid="inflow-next-payday"]')).toBeNull();
  });
  it('names every newly covered date in one question for a choice two pay days ahead', async () => {
    const w = await open({
      ...month,
      sources: [{ ...sourceDto, version: 'v1', payDays: [15, 25] }],
      inflows: [{ ...inflowDto, receivedOn: '2026-09-16' }],
    });
    const panel = await openPaydays(w);
    await selectNext(panel, '2026-10-25');
    await flushPromises();
    expect(norm(panel.get('[data-testid="payday-choice"]').text())).toContain('25 октября');
    expect(norm(panel.get('[role="group"] p').text())).toContain('25 сентября и 15 октября');
    expect(panel.get('[data-testid="payday-included"]').text()).toBe('Они уже входят в записанное');
  });
  it('ends the advance question when the sheet saves before the list refreshes', async () => {
    const w = await open({
      ...month,
      sources: [{ ...sourceDto, version: 'v1', payDays: [15, 25] }],
      inflows: [{ ...inflowDto, receivedOn: '2026-09-16' }],
    });
    const panel = await openPaydays(w);
    await selectNext(panel, '2026-10-15');
    expect(panel.get('[data-testid="payday-included"]').text()).toBe('Она уже входит в записанное');
    await panel.get('[data-testid="payday-record"]').trigger('click');
    await flushPromises();
    const sheet = w.getComponent({ name: 'PaydayActions' }).getComponent({ name: 'InflowSheet' });
    sheet.vm.$emit('saved');
    await flushPromises();
    expect(panel.find('[data-testid="payday-included"]').exists()).toBe(false);
  });
  it('forgets a resolved choice even if the covering receipt is corrected later', async () => {
    const client = appClient();
    const receipt = { ...inflowDto, receivedOn: '2026-09-16' };
    const w = mountPage(
      {
        ...month,
        sources: [{ ...sourceDto, version: 'v1', payDays: [15, 25] }],
        inflows: [receipt],
      },
      undefined,
      client,
    );
    await flushPromises();
    const panel = await openPaydays(w);
    await selectNext(panel, '2026-10-15');
    expect(panel.get('[data-testid="payday-included"]').text()).toBe('Она уже входит в записанное');
    const refresh = async (amount: string) => {
      receipt.amount = amount;
      await client.refetchQueries({ queryKey: ['inflows'] });
      await flushPromises();
    };
    await refresh('3000');
    expect(panel.get('select').element.value).toBe('2026-09-25');
    await refresh('1500');
    expect(panel.find('[data-testid="payday-included"]').exists()).toBe(false);
    await selectNext(panel, '2026-10-15');
    expect(panel.get('[data-testid="payday-included"]').text()).toBe('Она уже входит в записанное');
  });
  it('respects the close and asks about every missing date before the advance, guarding a second tap', async () => {
    const w = await open({
      ...month,
      sources: [{ ...sourceDto, version: 'v1', payDays: [9, 11, 15, 25] }],
    });
    const tap = async (id: string, detail = 0) => {
      await panel.get('[data-testid="' + id + '"]').trigger('click', { detail });
      await flushPromises();
    };
    const panel = await openPaydays(w);
    await selectNext(panel, '2026-10-09');
    expect(norm(panel.text())).toContain('Нет поступления за 11 сентября');
    await tap('payday-absent', 1);
    expect(norm(panel.text())).toContain('Нет поступления за 15 сентября');
    await tap('payday-absent', 1);
    expect(norm(panel.text())).toContain('Нет поступления за 15 сентября');
    await tap('payday-absent');
    expect(panel.get('[data-testid="payday-included"]').text()).toBe('Она уже входит в записанное');
    expect(norm(panel.text())).toContain('25 сентября');
    expect(w.find('[data-testid="payday-undo"]').exists()).toBe(false);
    await tap('payday-record');
    expect(document.querySelector('[data-testid="inflow-next-payday"] select')).toHaveProperty(
      'value',
      '2026-10-09',
    );
  });
  describe('the vessel', () => {
    it('names missing rates in the plan even before the first close', async () => {
      rateRows = [];
      const w = await open({
        ...month,
        snapshots: [],
        budgets: [{ ...groceries, currency: 'EUR', name: 'Books' }],
        expenses: [rent, { ...rent, id: groceries.id, currency: 'EUR', name: 'Music' }],
      });
      expect(w.get('[data-testid="dash-vessel"]').attributes('data-reason')).toBe('no-close');
      expect(at(w, 'vessel-omitted')).toMatch(/Нет курса.*Music.*Books/);
    });

    it('says what is free of the plan, until when and by which balances', async () => {
      const w = await open(kept);
      const card = w.get('[data-testid="dash-vessel"]');
      expect(card.attributes('data-state')).toBe('ok');
      expect(card.find('[data-testid="vessel-omitted"]').exists()).toBe(false);
      expect(at(w, 'capital-total')).toContain('950,00');
      expect(norm(card.get('h2').text())).toBe('Свободно до 10 октября');
      /* 810 planned, 50 gone, 500 of rent ahead. */
      expect(at(w, 'vessel-headline')).toContain('260,00');
      expect(at(w, 'vessel-as-of')).toBe('По остаткам на 17 сентября');
      expect(at(w, 'vessel-state')).toBe('В плане');
      /* The layer says its own sum. Only the calendar gives a daily amount. */
      expect(at(w, 'vessel-free')).toMatch(/^Свободно.*\$260$/);
      expect(at(w, 'dash-vessel')).not.toContain('в день');
      expect(at(w, 'vessel-today')).toBe('по плану на сегодня');
      /* Beside the figure there are no cents. */
      expect(at(w, 'vessel-gone')).toContain('−$50');
      expect(at(w, 'vessel-charges')).toContain('$500');
      expect(at(w, 'vessel-plan')).toContain('$810');
      for (const id of ['vessel-gone', 'vessel-charges', 'vessel-plan', 'vessel-pace'])
        expect(at(w, id)).not.toMatch(/,\d\d\b/);
      expect(at(w, 'vessel-pace')).toMatch(/^7-й день из 30\.\s+Ушло на .*\$22\b/);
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
      expect(at(w, 'vessel-free')).toMatch(/^Свободно.*\$100$/);
      expect(at(w, 'vessel-pace')).toContain('на счетах столько нет');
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
        /^План больше обычного: в нём годовые платежи, .*\$120$/,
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

    const why = (w: ReturnType<typeof mountPage>) => norm(at(w, 'vessel-as-of'));
    const sheet = [{ ...septemberLegacy, month: '2026-08', takenOn: null }];

    it('after a history from the sheet says which month can be closed, and from which day', async () => {
      const w = await open({ ...month, snapshots: sheet });
      expect(reason(w)).toBe('no-close');
      expect(why(w)).toBe(
        'Сколько ушло, станет видно, когда закроете первый месяц. Сентябрь можно закрыть с 1 октября.',
      );
      expect(w.find('[data-testid="vessel-action"]').exists()).toBe(false);
    });

    it('says no such thing where there is a fact, or a month to close already', async () => {
      for (const over of [{}, { snapshots: [] }]) {
        const w = await open({ ...month, ...over });
        expect(w.get('[data-testid="dash-vessel"]').text()).not.toContain('можно закрыть с');
        w.unmount();
      }
    });

    const OPENS = 'Сентябрь можно закрыть с 1 октября.';
    const opens = '[data-testid="vessel-opens"]';
    it.each([
      [
        'old-balances',
        { accounts: [{ ...account, balanceRecordedAt: '2026-08-18T08:00:00.000Z' }] },
      ],
      ['missing-inflow', { sources: [{ ...sourceDto, payDays: [15] }] }],
      ['more-money', { accounts: [{ ...account, balance: '5000' }] }],
    ])('names that day beside any other reason too: %s', async (code, over) => {
      const w = await open({ ...month, ...over });
      expect(reason(w)).toBe(code);
      /* The reason stays, with what to do about it, and the day comes after it. */
      expect(why(w)).not.toContain('можно закрыть');
      expect(at(w, 'vessel-opens')).toBe(OPENS);
      expect(at(w, 'dash-vessel').split(OPENS)).toHaveLength(2);
    });

    it('names it once where the reason itself is about it, and not at all where a month waits', async () => {
      const w = await open({ ...month, snapshots: sheet });
      expect(w.find(opens).exists()).toBe(false);
      for (const over of [{}, { snapshots: [] }]) {
        const other = await open({ ...month, ...over });
        expect(other.find(opens).exists()).toBe(false);
      }
    });

    it('says it when the transfers did not come, and not when the months did not', async () => {
      for (const [path, said] of [
        ['/transfers', true],
        ['/snapshots', false],
      ] as const) {
        const w = mountPage({ ...kept }, path);
        await settle();
        expect(reason(w)).toBe('not-loaded');
        expect(w.find(opens).exists(), path).toBe(said);
        failing = undefined;
      }
    });

    it('tells nothing by it while the amounts are hidden: a reason of theirs is not there, and neither is it', async () => {
      const hidden = amountsSwitch(true);
      const more = await open({ ...month, accounts: [{ ...account, balance: '5000' }] });
      expect(more.find(opens).exists()).toBe(false);
      const old = await open({
        ...month,
        accounts: [{ ...account, balanceRecordedAt: '2026-08-18T08:00:00.000Z' }],
      });
      expect(at(old, 'vessel-opens')).toBe(OPENS);
      hidden.value = false;
    });

    it('goes by the day where the person is: the last of the month in one place, the first in another', async () => {
      const zone = process.env.TZ;
      const at = new Date();
      try {
        for (const [tz, waits] of [
          ['Pacific/Honolulu', true],
          ['Asia/Tokyo', false],
        ] as const) {
          process.env.TZ = tz;
          vi.setSystemTime(new Date('2026-09-30T20:00:00Z'));
          const w = await open({ ...month, snapshots: sheet });
          expect(reason(w)).toBe('no-close');
          expect(why(w).includes('Сентябрь можно закрыть с 1 октября.')).toBe(waits);
          expect(w.find('[data-testid="vessel-action"]').exists()).toBe(!waits);
          w.unmount();
        }
      } finally {
        vi.setSystemTime(at);
        if (zone === undefined) delete process.env.TZ;
        else process.env.TZ = zone;
      }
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
      expect(w.find(dot).exists()).toBe(false);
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

  describe('the vessel and the recorded Spends', () => {
    const vessel = (w: ReturnType<typeof mountPage>) => w.get('[data-testid="dash-vessel"]');
    const reason = (w: ReturnType<typeof mountPage>) => vessel(w).attributes('data-reason');
    const free = (w: ReturnType<typeof mountPage>) => at(w, 'vessel-headline');
    const asked = () => paths.filter((p) => p.startsWith('/spends'));
    const id = (n: number) => `30303030-3030-4303-8303-${String(n).padStart(12, '0')}`;
    const spend = (n: number, amount: string, over: object = {}) => ({
      id: id(n),
      version: '1',
      accountId: ACCOUNT,
      way: 'counted',
      amount,
      currency: 'USD',
      accountAmount: amount,
      budgetId: null,
      budgetAmount: null,
      spentOn: '2026-09-16',
      note: null,
      createdAt: '2026-09-16T09:00:00.123456Z',
      knownAt: '2026-09-16T09:00:00.123456Z',
      updatedAt: '2026-09-16T09:00:00.123456Z',
      ...over,
    });
    /*
     * 2000 at the close and 1500 now; 500 of rent was due on the 15th and 1000 are for
     * groceries. The 500 that have gone may be the rent, and then 1000 are free. Where
     * they are known to be groceries the rent is still to go, and 500 are.
     */
    const card = { ...account, balance: '1500', hasSpends: true };
    const bought = {
      ...month,
      accounts: [card],
      expenses: [{ ...rent, billingDay: 15 }],
      budgets: [{ ...groceries, monthlyLimit: '1000' }],
      snapshots: [
        { ...augustClosed, balances: [{ accountId: ACCOUNT, amount: '2000', currency: 'USD' }] },
      ],
    };
    const pages = {
      '': { items: [spend(1, '300')], next: 'one more' },
      'one more': { items: [spend(1, '300'), spend(2, '150')], next: 'last' },
      last: { items: [spend(3, '50')], next: null },
    };
    beforeEach(() => void (paths.length = 0));

    it('can read the previous release’s inflow list only within its own month', async () => {
      const client = appClient();
      const data = { ...bought, spends: pages };
      const w = mountPage(data, undefined, client);
      await settle();
      const saved = free(w);
      w.unmount();
      const [[key, rows]] = client.getQueriesData({ queryKey: ['inflows'] }) as [
        [readonly [string, object], unknown],
      ];
      client.removeQueries({ queryKey: ['inflows'] });
      client.setQueryData(['inflows', { ...key[1], to: '2026-09-30' }], rows);
      unreachable = () => true;
      onlineManager.setOnline(false);
      const again = mountPage(data, undefined, client);
      await settle();
      expect(free(again)).toBe(saved);
      again.unmount();
      vi.setSystemTime(new Date('2026-10-01T10:00:00Z'));
      const october = mountPage(data, undefined, client);
      await settle();
      expect(october.find('[data-testid="dash-offline"]').exists()).toBe(true);
    });

    it.each([
      ['2026-09-17', '2026-09-18', '2026-08', false],
      ['2026-09-30', '2026-10-01', '2026-08', false],
      ['2026-12-31', '2027-01-01', '2026-11', false],
      ['2026-12-31', '2027-01-01', '2026-11', true],
    ] as const)(
      'retains the saved period overnight from %s to %s, closed %s, device online %s',
      async (day, next, month, online) => {
        vi.setSystemTime(new Date(day + 'T12:00:00Z'));
        const stop = keepToday();
        const client = appClient();
        const data = {
          ...bought,
          accounts: [{ ...card, balanceRecordedAt: day + 'T11:00:00Z' }],
          snapshots: [
            { ...bought.snapshots[0]!, month, takenOn: day, takenAt: day + 'T01:00:00Z' },
          ],
          spends: {
            '': {
              items: [
                spend(1, '500', {
                  spentOn: day,
                  knownAt: day + 'T10:00:00Z',
                  createdAt: day + 'T10:00:00Z',
                }),
              ],
              next: null,
            },
          },
        };
        try {
          const w = mountPage(data, undefined, client);
          await settle();
          expect(reason(w)).toBeUndefined();
          const saved = free(w);
          unreachable = () => true;
          onlineManager.setOnline(online);
          vi.setSystemTime(new Date(next + 'T01:00:00Z'));
          document.dispatchEvent(new Event('visibilitychange'));
          await settle();
          expect(w.find('[data-testid="dash-offline"]').exists()).toBe(false);
          expect(reason(w)).toBeUndefined();
          expect(free(w)).toBe(saved);
          expect(at(w, 'vessel-pace')).toContain('1-й день');
          w.unmount();
          const again = mountPage(data, undefined, client);
          await settle();
          expect(free(again)).toBe(saved);
          paths.length = 0;
          unreachable = () => false;
          onlineManager.setOnline(true);
          if (online) await client.invalidateQueries({ queryKey: ['accounts'], exact: true });
          await settle();
          expect(reason(again)).toBeUndefined();
          if (next.endsWith('-01')) {
            expect(asked().some((p) => p.includes('from=' + day.slice(0, 7) + '-01'))).toBe(true);
            expect(paths.some((p) => p.startsWith('/inflows?'))).toBe(true);
          }
        } finally {
          stop();
        }
      },
    );

    it('asks for none where no account has any, and Home is as it was', async () => {
      const none = { ...bought, accounts: [{ ...card, hasSpends: false }] };
      const w = await open(none);
      expect(asked()).toEqual([]);
      expect(free(w)).toContain('1 000,00');
    });

    it('reads all the pages, and counts one that is on two of them once', async () => {
      const w = mountPage({ ...bought, spends: pages });
      await settle();
      expect(asked().map((p) => new URLSearchParams(p.split('?')[1]).get('before'))).toEqual([
        null,
        'one more',
        'last',
      ]);
      expect(asked()[0]).toContain('from=2026-08-01&knownAfter=2026-07-31T00%3A00%3A00.000Z');
      expect(free(w)).toContain('500,00');
      expect(at(w, 'vessel-gone')).toContain('500');
    });

    it('shows no number until the last page is here', async () => {
      inFlight = (path) => path.includes('before=last');
      const w = mountPage({ ...bought, spends: pages });
      await settle();
      expect(asked()).toHaveLength(3);
      expect(w.find('[data-testid="dash-vessel"]').exists()).toBe(false);
    });

    it.each([
      '/spends?',
      '/spends?from=2026-08-01&knownAfter=2026-07-31T00%3A00%3A00.000Z&limit=200&before=last',
    ])('says that they did not load, and asks again from the first page: %s', async (path) => {
      const w = mountPage({ ...bought, spends: pages }, path);
      await settle();
      expect(reason(w)).toBe('spends-not-loaded');
      expect(at(w, 'vessel-state')).toBe('План, без факта');
      expect(at(w, 'vessel-as-of')).toBe('Траты не загрузились, поэтому неизвестно, сколько ушло');
      expect(at(w, 'vessel-action')).toBe('Повторить');
      failing = undefined;
      await w.get('[data-testid="vessel-action"]').trigger('click');
      await settle();
      expect(free(w)).toContain('500,00');
    });

    it('says so without a connection too, and the number comes with it', async () => {
      const client = appClient();
      const w = mountPage({ ...bought, spends: pages }, undefined, client);
      unreachable = (path) => path.startsWith('/spends');
      await settle();
      onlineManager.setOnline(false);
      await settle();
      expect(reason(w)).toBe('spends-not-loaded');
      unreachable = () => false;
      onlineManager.setOnline(true);
      await settle();
      if (reason(w)) {
        await w.get('[data-testid="vessel-action"]').trigger('click');
        await settle();
      }
      expect(free(w)).toContain('500,00');
    });

    it('leaves the number alone while the first one of another device is on its way', async () => {
      const client = appClient();
      const data = { ...bought, accounts: [{ ...card, hasSpends: false }], spends: pages };
      const w = mountPage(data, undefined, client);
      await settle();
      expect(free(w)).toContain('1 000,00');
      inFlight = (path) => path.startsWith('/spends');
      data.accounts = [{ ...card, balance: '1400', hasSpends: true }];
      await client.refetchQueries({ queryKey: ['accounts'], exact: true });
      await settle();
      expect(asked()).toHaveLength(1);
      expect(free(w)).toContain('1 000,00');
      inFlight = () => false;
      await client.cancelQueries({ queryKey: ['accounts', 'spends'] });
      await client.refetchQueries({ queryKey: ['accounts', 'spends'] });
      await settle();
      /* 600 gone, 500 of them for groceries: 100 may be of the rent, and 400 of it are ahead. */
      expect(free(w)).toContain('500,00');
      expect(at(w, 'vessel-gone')).toContain('600');
    });

    it('reads them again with the balances, for either may be news of the other', async () => {
      const client = appClient();
      const w = mountPage({ ...bought, spends: pages }, undefined, client);
      await settle();
      expect(free(w)).toContain('500,00');
      paths.length = 0;
      await client.invalidateQueries({ queryKey: ['accounts'] });
      expect(asked()).toHaveLength(3);
    });

    /*
     * The findings of the review of TASK-219. On another device 400 more were spent and
     * the balance is 1500 now: 500 have gone, all of them known, so the rent is still
     * ahead and 500 are free. With the list of before it the 900 of yesterday stood there.
     */
    describe('a new balance beside a list of before it', () => {
      const entry = (n: number) => ({ id: id(900 + n), version: String(n) });
      const before = { ...card, balance: '1900', current: entry(1) };
      const after = { ...card, balance: '1500', current: entry(2) };
      const listed = { '': { items: [spend(1, '100')], next: null } };
      const both = { '': { items: [spend(2, '400'), spend(1, '100')], next: null } };
      const opened = async () => {
        const client = appClient();
        const data = { ...bought, accounts: [before], spends: listed as typeof pages | object };
        const w = mountPage(data as never, undefined, client);
        await settle();
        expect(free(w)).toContain('900,00');
        data.accounts = [after];
        return { client, data, w };
      };

      it.each(['/spends', '/spends?from=2026-08-01'])(
        'gives no number once the new list has failed, and the right one after «Retry»: %s',
        async (path) => {
          const { client, data, w } = await opened();
          failing = path;
          await client.invalidateQueries({ queryKey: ['accounts'] });
          await settle();
          expect(reason(w)).toBe('spends-not-loaded');
          expect(at(w, 'vessel-action')).toBe('Повторить');
          data.spends = both;
          failing = undefined;
          await w.get('[data-testid="vessel-action"]').trigger('click');
          await settle();
          expect(free(w)).toContain('500,00');
        },
      );

      /* A purchase that was in the balance already: neither the balance nor its entry is new. */
      it.each(['/spends', '/spends?from=2026-08-01', 'before=more'])(
        'and no number either where the balance is the same: %s',
        async (path) => {
          const client = appClient();
          const data = { ...bought, accounts: [after], spends: listed as typeof pages | object };
          const w = mountPage(data as never, undefined, client);
          await settle();
          expect(free(w)).toContain('900,00');
          data.spends = {
            '': { items: [spend(2, '400')], next: 'more' },
            more: { items: [spend(1, '100')], next: null },
          };
          refusing = (asked) => asked.includes(path);
          await client.invalidateQueries({ queryKey: ['accounts'] });
          await settle();
          expect(reason(w)).toBe('spends-not-loaded');
          expect(at(w, 'vessel-action')).toBe('Повторить');
          refusing = () => false;
          await w.get('[data-testid="vessel-action"]').trigger('click');
          await settle();
          expect(free(w)).toContain('500,00');
        },
      );

      it('counts by the list on the device while there is no connection', async () => {
        const { client, data, w } = await opened();
        data.accounts = [before];
        unreachable = (path) => path.startsWith('/spends');
        await client.invalidateQueries({ queryKey: ['accounts'] });
        await settle();
        expect(free(w)).toContain('900,00');
      });

      it('nor after a second page that failed or that the server gives over and over', async () => {
        const { client, data, w } = await opened();
        const first = { items: [spend(2, '400')], next: 'more' };
        data.spends = { '': first };
        unreachable = (path) => path.includes('before=more');
        await client.invalidateQueries({ queryKey: ['accounts'] });
        await settle();
        expect(reason(w)).toBe('spends-not-loaded');
        unreachable = () => false;
        data.spends = {
          '': { items: [], next: 'a' },
          a: { items: [spend(2, '400')], next: 'b' },
          b: { items: [], next: 'a' },
        };
        await w.get('[data-testid="vessel-action"]').trigger('click');
        await settle();
        expect(reason(w)).toBe('spends-not-loaded');
      });

      it('leaves the numbers of before both while the list is on its way', async () => {
        const { client, data, w } = await opened();
        data.spends = both;
        inFlight = (path) => path.startsWith('/spends');
        await client.refetchQueries({ queryKey: ['accounts'], exact: true });
        await settle();
        expect(free(w)).toContain('900,00');
        expect(at(w, 'vessel-gone')).toContain('100');
        expect(showsOldNumbers()).toBe(true);
        inFlight = () => false;
        await client.cancelQueries({ queryKey: ['accounts', 'spends'] });
        await client.refetchQueries({ queryKey: ['accounts', 'spends'] });
        await settle();
        expect(free(w)).toContain('500,00');
        expect(showsOldNumbers()).toBe(false);
      });

      it('reads the list again where it was answered before the balance', async () => {
        const { client, data, w } = await opened();
        /* The list came first, with nothing new in it; then the purchase, then the balance. */
        await client.refetchQueries({ queryKey: ['accounts', 'spends'] });
        data.spends = both;
        await client.refetchQueries({ queryKey: ['accounts'], exact: true });
        await settle();
        expect(free(w)).toContain('500,00');
      });

      it('keeps one list on the device, however often the balance changes', async () => {
        const { client } = await opened();
        await client.refetchQueries({ queryKey: ['accounts'], exact: true });
        await settle();
        expect(client.getQueryCache().findAll({ queryKey: ['accounts', 'spends'] })).toHaveLength(
          1,
        );
      });

      it('takes no list for a failure where the server says that there are some', async () => {
        const { client, data, w } = await opened();
        delete (data as { spends?: unknown }).spends;
        await client.invalidateQueries({ queryKey: ['accounts'] });
        await settle();
        expect(reason(w)).toBe('spends-not-loaded');
      });
    });

    it('takes a server of before the Spends for one without any', async () => {
      const old = { ...card, hasSpends: undefined };
      const w = await open({ ...bought, accounts: [old] });
      await settle();
      expect(asked()).toHaveLength(1);
      expect(reason(w)).toBeUndefined();
      expect(free(w)).toContain('1 000,00');
    });

    it('keeps a reason that has nothing to do with them', async () => {
      const w = mountPage({ ...bought, snapshots: [], spends: pages }, '/spends');
      await settle();
      expect(reason(w)).toBe('no-close');
    });

    it('is one page with the amounts hidden, whatever they would tell', async () => {
      const hidden = amountsSwitch(true);
      stillClock();
      const seen = [];
      for (const balance of ['1500', '1400', '9000']) {
        const w = mountPage({ ...bought, accounts: [{ ...card, balance }] }, '/spends');
        await settle();
        expect(reason(w)).toBe('spends-not-loaded');
        seen.push(vessel(w).html());
        w.unmount();
      }
      expect(new Set(seen).size).toBe(1);
      hidden.value = false;
    });

    describe('one that waits in the queue', () => {
      /** Made as the sheet will make it: in the journal's queue, and off the account at once. */
      const wait = (client: QueryClient, amount: string, sent?: Promise<string>) => {
        const key = `key-${amount}`;
        const mutation = client.getMutationCache().build(client, {
          mutationKey: [...CREATE_SPEND_KEY],
          networkMode: 'online',
          scope: { id: 'journal' },
          mutationFn: async () => {
            rememberSentId(client, pendingId(key), (await sent)!);
          },
          onSettled: () => client.invalidateQueries({ queryKey: ['accounts'] }),
        });
        return mutation.execute({
          ownerId: profile.id,
          idempotencyKey: key,
          input: {
            way: 'debit',
            accountId: ACCOUNT,
            amount,
            currency: 'USD',
            spentOn: '2026-09-17',
            seen: { current: null, stated: null },
          },
        });
      };

      it('is counted at once, before any is on the server', async () => {
        const client = appClient();
        const none = { ...bought, accounts: [{ ...card, hasSpends: false }] };
        const w = mountPage(none, undefined, client);
        await settle();
        expect(free(w)).toContain('1 000,00');
        onlineManager.setOnline(false);
        void wait(client, '500');
        await settle();
        expect(asked()).toEqual([]);
        expect(free(w)).toContain('500,00');
      });

      it('joins the ones on the server, and is not counted twice as it lands there', async () => {
        const client = appClient();
        const items = [spend(1, '300')];
        const data = { ...bought, spends: { '': { items, next: null } } };
        const w = mountPage(data, undefined, client);
        await settle();
        /* 300 of the 500 are known: the other 200 may be of the rent, and 300 of it are ahead. */
        expect(free(w)).toContain('700,00');
        onlineManager.setOnline(false);
        let answer!: (id: string) => void;
        const landed = wait(client, '100', new Promise((r) => (answer = r)));
        client.setQueryData(['accounts'], [{ ...card, balance: '1400' }]);
        await settle();
        expect(free(w)).toContain('600,00');
        data.accounts = [{ ...card, balance: '1400' }];
        items.push(spend(2, '100', { way: 'debit' }));
        const shown = new Set<string>();
        const stop = client
          .getQueryCache()
          .subscribe(() => void nextTick(() => shown.add(free(w))));
        onlineManager.setOnline(true);
        answer(id(2));
        await landed;
        await settle();
        stop();
        expect(shown.size).toBeGreaterThan(0);
        expect([...shown].filter((x) => !x.includes('600,00'))).toEqual([]);
        expect(free(w)).toContain('600,00');
      });

      it('is not forgotten once it is on the server and the list cannot be read', async () => {
        const client = appClient();
        const entry = (n: number) => ({ id: id(900 + n), version: String(n) });
        const items = [spend(1, '100')];
        const data = {
          ...bought,
          accounts: [{ ...card, balance: '1900', current: entry(1) }],
          spends: { '': { items, next: null } },
        };
        const w = mountPage(data, undefined, client);
        await settle();
        expect(free(w)).toContain('900,00');
        onlineManager.setOnline(false);
        let answer!: (id: string) => void;
        const landed = wait(client, '400', new Promise((r) => (answer = r)));
        client.setQueryData(['accounts'], [{ ...card, balance: '1500', current: entry(1) }]);
        await settle();
        expect(free(w)).toContain('500,00');
        data.accounts = [{ ...card, balance: '1500', current: entry(2) }];
        failing = '/spends';
        onlineManager.setOnline(true);
        answer(id(2));
        await landed;
        await settle();
        expect(reason(w)).toBe('spends-not-loaded');
      });
    });
  });

  /* The findings of the independent review of TASK-180: the main figure never lies. */
  describe('the vessel, in the order things were written down', () => {
    const vessel = (w: ReturnType<typeof mountPage>) => w.get('[data-testid="dash-vessel"]');
    const reason = (w: ReturnType<typeof mountPage>) => vessel(w).attributes('data-reason');
    const title = (w: ReturnType<typeof mountPage>) => norm(vessel(w).get('h2').text());
    const noInflowButton = (w: ReturnType<typeof mountPage>) => {
      expect(w.text()).not.toContain('Записать поступление');
      expect(w.find('[data-testid="vessel-action"]').exists()).toBe(false);
    };
    const pay = { ...inflowDto, receivedOn: '2026-09-10', amount: '3000' };
    const written = '2026-09-17T08:00:00.000Z';
    /** Pay of 3000 on the day of the close, already in the balance of now. */
    const paid = {
      ...month,
      sources: [{ ...sourceDto, payDays: [10] }],
      accounts: [{ ...account, balance: '3950', balanceRecordedAt: written }],
    };

    it.each([
      { when: 'after the close', createdAt: '2026-09-10T12:00:01.000Z', account: ACCOUNT },
      { when: 'days after the close', createdAt: '2026-09-12T09:00:00.000Z', account: null },
    ])('counts pay of the closing day written $when', async ({ createdAt, account: to }) => {
      const w = await open({
        ...paid,
        inflows: [{ ...pay, createdAt, accountId: to, creditedAmount: to && '3000' }],
      });
      expect(reason(w)).toBeUndefined();
      /* 1000 at the close and 3000 of pay, 3950 now: 50 gone. */
      expect(at(w, 'vessel-gone')).toContain('−$50');
      expect(at(w, 'vessel-headline')).toContain('260,00');
    });

    it('does not count twice the pay that was in the closed month', async () => {
      const w = await open({
        ...paid,
        accounts: [{ ...account, balance: '950', balanceRecordedAt: written }],
        inflows: [
          {
            ...pay,
            createdAt: '2026-09-10T11:59:59.000Z',
            accountId: ACCOUNT,
            creditedAmount: '3000',
          },
        ],
      });
      expect(at(w, 'vessel-gone')).toContain('−$50');
    });

    it.each([ACCOUNT, null])(
      'says that the order is unknown where an older API leaves the time out, and asks for nothing (account: %s)',
      async (to) => {
        const w = await open({
          ...paid,
          inflows: [{ ...pay, accountId: to, creditedAmount: to && '3000' }],
        });
        expect(reason(w)).toBe('no-order');
        expect(at(w, 'vessel-state')).toBe('План, без факта');
        expect(at(w, 'vessel-as-of')).toContain('Неизвестно, что записано до закрытия месяца');
        noInflowButton(w);
      },
    );

    it('says the same of a snapshot without its time', async () => {
      const w = await open({
        ...paid,
        snapshots: [{ ...augustClosed, takenAt: undefined }],
        inflows: [{ ...pay, createdAt: '2026-09-10T12:00:01.000Z' }],
      });
      expect(reason(w)).toBe('no-order');
      noInflowButton(w);
    });

    it('leads to the recorded inflow that may be the pay, and never to one more', async () => {
      const w = await open({
        ...month,
        sources: [{ ...sourceDto, payDays: [16] }],
        inflows: [
          {
            ...pay,
            receivedOn: '2026-09-08',
            amount: '500',
            createdAt: '2026-09-08T09:00:00.000Z',
          },
        ],
      });
      expect(reason(w)).toBe('missing-inflow');
      expect(at(w, 'vessel-as-of')).toContain('Похожее уже записано с другой датой');
      const action = w.get('[data-testid="vessel-action"]');
      expect(action.text()).toContain('Проверить поступления');
      expect(action.attributes('href')).toBe(`/plan/income/${SRC}`);
      expect(w.text()).not.toContain('Записать поступление');
    });

    it('does not ask for pay that is written and not saved yet', async () => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const other = {
        ...sourceDto,
        id: 'b4444444-4444-4444-8444-444444444444',
        separate: true,
        isPrimary: false,
      };
      const due = { ...month, sources: [{ ...sourceDto, payDays: [15] }, other] };
      const w = mountPage(due, undefined, client);
      await flushPromises();
      expect(at(w, 'vessel-action')).toContain('Записать поступление');

      const write = (user: string) => [
        {
          id: 'w1',
          mutationKey: ['inflows', 'create'],
          variables: { input: {}, idempotencyKey: 'k', ownerId: user },
          reason: 'rejected',
        },
      ];
      client.setQueryData([...UNSAVED_KEY], write('somebody-else'));
      await flushPromises();
      expect(at(w, 'vessel-action')).toContain('Записать поступление');
      client.setQueryData(
        [...UNSAVED_KEY],
        write(profile.id).map((row) => ({
          ...row,
          variables: { ...row.variables, input: { incomeSourceId: other.id } },
        })),
      );
      await flushPromises();
      expect(at(w, 'vessel-action')).toContain('Записать поступление');
      client.setQueryData([...UNSAVED_KEY], write(profile.id));
      await flushPromises();
      expect(at(w, 'vessel-as-of')).toContain('ещё не сохранено');
      noInflowButton(w);
    });

    it('does not ask for pay whose write is on its way', async () => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const w = mountPage(
        { ...month, accounts: [{ ...account, balance: '5000' }] },
        undefined,
        client,
      );
      await flushPromises();
      expect(reason(w)).toBe('more-money');
      let answer!: () => void;
      const sending = client
        .getMutationCache()
        .build(client, {
          mutationKey: ['inflows', 'create'],
          mutationFn: () => new Promise((done) => (answer = () => done(inflowDto))),
        })
        .execute({
          ownerId: profile.id,
          idempotencyKey: 'k',
          input: { incomeSourceId: SRC, amount: '1', currency: 'USD', receivedOn: '2026-09-17' },
        });
      await settle();
      noInflowButton(w);
      answer();
      await sending;
      await settle();
      expect(at(w, 'vessel-action')).toContain('Записать поступление');
    });

    it('waits for the pay all through its day, and asks for it the day after', async () => {
      const due = {
        ...month,
        sources: [{ ...sourceDto, payDays: [17] }],
        accounts: [{ ...account, balance: '950' }],
      };
      expect(reason(await open(due))).toBeUndefined();
      vi.setSystemTime(new Date('2026-09-18T09:00:00.000Z'));
      expect(reason(await open(due))).toBe('missing-inflow');
    });

    it('is never about a day that is over: the last day is called today, and the next one asks for the close', async () => {
      const last = {
        ...kept,
        accounts: [{ ...account, balance: '950', balanceRecordedAt: '2026-10-10T08:00:00.000Z' }],
      };
      vi.setSystemTime(new Date('2026-10-10T09:00:00.000Z'));
      expect(title(await open(last))).toBe('Свободно на сегодня');
      vi.setSystemTime(new Date('2026-10-11T09:00:00.000Z'));
      const over = await open(last);
      expect(reason(over)).toBe('late-close');
      expect(title(over)).toBe('Свободно по плану на месяц');
    });

    it('turns with the day while it is left open', async () => {
      const w = await open(kept);
      expect(at(w, 'vessel-pace')).toMatch(/^7-й день/);
      const stop = keepToday();
      vi.setSystemTime(new Date('2026-09-18T09:00:00.000Z'));
      document.dispatchEvent(new Event('visibilitychange'));
      await flushPromises();
      expect(at(w, 'vessel-pace')).toMatch(/^8-й день/);
      expect(w.find('[data-testid="dash-day-2026-09-18"]').attributes('aria-current')).toBe('date');
      stop();
    });

    it('starts an account opened since the close from its first balance', async () => {
      const card = {
        ...account,
        id: '26262626-2626-4262-8262-262626262626',
        name: 'Credit',
        balance: '-430',
        firstBalance: { amount: '-400', createdAt: '2026-09-14T08:00:00.000Z' },
      };
      const w = await open({ ...kept, accounts: [...kept.accounts, card] });
      /* The debt it came with is not spending, the 30 after it are. */
      expect(at(w, 'vessel-gone')).toContain('−$80');
    });

    const second = '27272727-2727-4272-8272-272727272727';
    const two = (first: string, later: string, balance = '500') => ({
      ...month,
      expenses: [{ ...rent, billingDay: 13 }],
      accounts: [
        { ...account, balance: '1000', balanceRecordedAt: first },
        { ...account, id: second, name: 'Cash', balance, balanceRecordedAt: later },
      ],
      snapshots: [
        {
          ...augustClosed,
          balances: [
            augustClosed.balances[0]!,
            { accountId: second, amount: '1000', currency: 'USD' },
          ],
        },
      ],
    });

    it.each([
      { spent: 'may be the charge', balance: '700', id: 'vessel-uneven' },
      { spent: 'breaks the plan unless it is the charge', balance: '600', id: 'vessel-action' },
    ])('names the account to update where what is spent $spent', async ({ balance, id }) => {
      const data = two('2026-09-11T08:00:00.000Z', '2026-09-17T08:00:00.000Z', balance);
      const w = await open(data);
      expect(norm(w.text())).toMatch(/идно, прошли ли [^.]*\. Обновите: Card/);
      expect(reason(w)).toBe(id === 'vessel-uneven' ? undefined : 'mixed-days');
      await w.get(`[data-testid="${id}"]`).trigger('click');
      await settle();
      const { default: RecordBalanceSheet } =
        await import('../src/modules/accounts/ui/RecordBalanceSheet.vue');
      expect(w.getComponent(RecordBalanceSheet).props('accountId')).toBe(ACCOUNT);
      w.unmount();
    });

    it('says nothing of the days where they are one', async () => {
      const w = await open(two('2026-09-17T07:00:00.000Z', '2026-09-17T08:00:00.000Z'));
      expect(w.text()).not.toMatch(/идно, прошли ли/);
    });

    /** The evening of a day in Greenwich is the morning of the next one there. */
    const inTokyo = async (run: () => Promise<void>) => {
      const zone = process.env.TZ;
      process.env.TZ = 'Asia/Tokyo';
      try {
        await run();
      } finally {
        if (zone === undefined) delete process.env.TZ;
        else process.env.TZ = zone;
      }
    };
    it('takes the day of a balance where the person is, not in Greenwich', () =>
      inTokyo(async () => {
        const w = await open({
          ...kept,
          sources: [sourceDto],
          accounts: [{ ...account, balance: '950', balanceRecordedAt: '2026-09-16T16:00:00.000Z' }],
        });
        expect(at(w, 'dash-spending')).toContain('17 сентября');
        expect(at(w, 'vessel-as-of')).toBe('По остаткам на 17 сентября');
      }));

    const transfer = (n: number, day: string) => ({
      id: `28282828-2828-4282-8282-${String(n).padStart(12, '0')}`,
      fromAccountId: ACCOUNT,
      toAccountId: second,
      amountSent: '1',
      amountReceived: '1',
      fee: null,
      occurredAt: `${day}T08:00:00.000Z`,
      createdAt: `${day}T08:00:00.000Z`,
      realisedRate: null,
      note: null,
    });
    it('does not trust a full page of transfers that all are of the period', async () => {
      const full = (day: string) => Array.from({ length: 200 }, (_, i) => transfer(i, day));
      const w = await open({ ...kept, transfers: full('2026-09-12') });
      expect(reason(w)).toBe('not-loaded');
      /* One older than the period is there: nothing of it was cut off. */
      const whole = await open({
        ...kept,
        transfers: [...full('2026-09-12').slice(1), transfer(900, '2026-05-01')],
      });
      expect(reason(whole)).toBeUndefined();
    });

    it('takes the day of an exchange where the person is too', () =>
      inTokyo(async () => {
        /* Already the 11th there, so it is after the close even where nobody says when it was written. */
        const exchange = {
          ...transfer(1, '2026-09-10'),
          occurredAt: '2026-09-10T16:00:00.000Z',
          createdAt: undefined,
        };
        const both = two('2026-09-17T07:00:00.000Z', '2026-09-17T08:00:00.000Z');
        expect(reason(await open({ ...both, transfers: [exchange] }))).toBeUndefined();
        const before = { ...exchange, occurredAt: '2026-09-10T14:00:00.000Z' };
        expect(reason(await open({ ...both, transfers: [before] }))).toBe('no-order');
      }));

    it('takes a transfer of the closing day by the time it was written', async () => {
      const both = two('2026-09-17T07:00:00.000Z', '2026-09-17T08:00:00.000Z');
      const moved = (createdAt?: string) => ({
        ...both,
        transfers: [{ ...transfer(1, '2026-09-10'), createdAt }],
      });
      expect(reason(await open(moved('2026-09-10T12:00:01.000Z')))).toBeUndefined();
      expect(reason(await open(moved()))).toBe('no-order');
    });

    describe('on a pay day', () => {
      const payDay = { ...kept, sources: [{ ...sourceDto, payDays: [17] }] };
      const line = '[data-testid="vessel-pay-today"]';

      it('says under the figure that it may hold the pay, and records it', async () => {
        const w = await open(payDay);
        expect(reason(w)).toBeUndefined();
        expect(at(w, 'vessel-headline')).toContain('260,00');
        expect(at(w, 'vessel-pay-today')).toBe(
          'Сегодня день выплаты. Если деньги уже пришли, запишите поступление, иначе «Свободно» завышено.',
        );
        expect(w.get('[data-testid="vessel-headline"]').element.nextElementSibling).toBe(
          w.get(line).element,
        );
        /* Nothing is called «on plan». */
        expect(w.find('[data-testid="vessel-state"]').exists()).toBe(false);
        const { InflowSheet } = await import('../src/modules/income/index.js');
        await w.get('[data-testid="vessel-pay-action"]').trigger('click');
        expect(w.getComponent(InflowSheet).props()).toMatchObject({
          open: true,
          sourceId: SRC,
          held: expect.stringMatching(/^Если деньги уже в остатке, счёт не нужен\. Если остаток /),
        });
      });

      it('keeps an alarm, which the pay does not take back, and names what is too low', async () => {
        const w = await open({ ...payDay, accounts: [{ ...account, balance: '600' }] });
        expect(at(w, 'vessel-state')).toBe('План превышен');
        expect(at(w, 'vessel-pay-today')).toContain('иначе «Ушло» занижено');
      });

      it.each([
        {
          what: 'the balance is from yesterday',
          over: {
            accounts: [
              { ...account, balance: '950', balanceRecordedAt: '2026-09-16T08:00:00.000Z' },
            ],
          },
        },
        {
          what: 'the pay is recorded',
          plan: true,
          over: {
            accounts: [{ ...account, balance: '3950' }],
            inflows: [{ ...pay, receivedOn: '2026-09-17', createdAt: written }],
          },
        },
        {
          what: 'something like it is recorded',
          over: {
            inflows: [
              {
                ...pay,
                amount: '500',
                receivedOn: '2026-09-08',
                createdAt: '2026-09-08T09:00:00.000Z',
              },
            ],
          },
        },
      ])('asks for nothing where $what', async ({ over, plan = false }) => {
        const w = await open({ ...payDay, ...over });
        expect(reason(w)).toBeUndefined();
        expect(w.find(line).exists()).toBe(false);
        /* And calls nothing «on plan» until the pay itself is there. */
        expect(w.find('[data-testid="vessel-state"]').exists()).toBe(plan);
      });

      it('does not ask for pay that is on its way already', async () => {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const w = mountPage(payDay, undefined, client);
        await flushPromises();
        expect(w.find(line).exists()).toBe(true);
        client.setQueryData(
          [...UNSAVED_KEY],
          [
            {
              id: 'w1',
              mutationKey: ['inflows', 'create'],
              variables: { input: {}, idempotencyKey: 'k', ownerId: profile.id },
              reason: 'rejected',
            },
          ],
        );
        await flushPromises();
        expect(w.find(line).exists()).toBe(false);
        noInflowButton(w);
        /* It is not in the figure yet, so «on plan» is not said either. */
        expect(w.find('[data-testid="vessel-state"]').exists()).toBe(false);
      });

      it('has no share of a day where the money is to last until tonight', async () => {
        const w = await open({
          ...payDay,
          expenses: [],
          budgets: [{ ...groceries, monthlyLimit: '2000' }],
          accounts: [{ ...account, balance: '600', balanceRecordedAt: '2026-09-16T08:00:00.000Z' }],
          snapshots: [
            { ...augustClosed, balances: [{ ...augustClosed.balances[0]!, amount: '650' }] },
          ],
        });
        expect(title(w)).toBe('Свободно на сегодня');
        expect(w.text()).not.toContain('в день');
      });
    });

    describe('before a pay day', () => {
      /* 400 has gone by the 14th, and on the 16th the balance is up by the 340 due on the 20th. */
      const entry = (n: number, day: string, amount: string, origin = 'manual') => ({
        id: `9090909${n}-9090-4090-8090-909090909090`,
        accountId: ACCOUNT,
        transferId: null,
        amount,
        recordedAt: `${day}T08:00:00.000Z`,
        note: null,
        origin,
      });
      const journal = [
        entry(3, '2026-09-16', '940'),
        entry(2, '2026-09-14', '600'),
        entry(1, '2026-09-10', '1000'),
      ];
      const early = {
        ...kept,
        sources: [{ ...sourceDto, grossAmount: '340', netMonthly: '340', payDays: [20] }],
        accounts: [{ ...account, balance: '940', balanceRecordedAt: '2026-09-16T08:00:00.000Z' }],
        journal,
      };
      const line = '[data-testid="vessel-pay-today"]';

      it('a separate receipt cannot explain the rise before payday or enter the journal check', async () => {
        const other = { ...sourceDto, id: euroSourceDto.id, isPrimary: false, payDays: [] };
        const inflows = [
          {
            ...pay,
            incomeSourceId: other.id,
            amount: '340',
            receivedOn: '2026-09-16',
            createdAt: '2026-09-16T09:00:00.000Z',
          },
        ];
        const read = (separate: boolean) =>
          open({
            ...early,
            sources: [...early.sources, { ...other, separate }],
            inflows,
          });
        const journals = vi.spyOn(dashboard, 'payJournals');
        try {
          const own = await read(false);
          expect(own.find(line).exists()).toBe(false);
          expect(journals.mock.lastCall?.[0].inflows.map((f) => f.id)).toEqual([pay.id]);
          own.unmount();
          const separate = await read(true);
          expect(at(separate, 'vessel-pay-today')).toMatch(/^Возможно, выплата уже на счёте/);
          expect(at(separate, 'vessel-headline')).toContain('250,00');
          expect(journals.mock.lastCall?.[0].inflows).toEqual([]);
        } finally {
          journals.mockRestore();
        }
      });

      it('says that the pay may be in already, and records it on the day of the balance', async () => {
        const w = await open(early);
        expect(reason(w)).toBeUndefined();
        expect(at(w, 'vessel-headline')).toContain('250,00');
        expect(at(w, 'vessel-pay-today')).toMatch(/^Возможно, выплата уже на счёте/);
        expect(at(w, 'vessel-pay-today')).toContain('«Свободно» завышено');
        expect(w.find('[data-testid="vessel-state"]').exists()).toBe(false);
        expect(at(w, 'vessel-pace')).toBe('7-й день из 30.');
        const { InflowSheet } = await import('../src/modules/income/index.js');
        await w.get('[data-testid="vessel-pay-action"]').trigger('click');
        expect(w.getComponent(InflowSheet).props()).toMatchObject({
          open: true,
          sourceId: SRC,
          day: '2026-09-16',
          held: 'Если деньги уже в остатке, счёт не нужен.',
        });
      });

      it.each([
        {
          what: 'the balance was moved by a transfer',
          over: { journal: [entry(3, '2026-09-16', '940', 'transfer'), ...journal.slice(1)] },
        },
        {
          what: 'the money came back with a Spend that was deleted',
          over: {
            journal: [{ ...entry(3, '2026-09-16', '940'), bySpend: true }, ...journal.slice(1)],
          },
        },
        {
          what: 'the pay is recorded',
          over: {
            inflows: [
              {
                ...pay,
                amount: '340',
                receivedOn: '2026-09-16',
                createdAt: '2026-09-16T09:00:00.000Z',
              },
            ],
          },
        },
        {
          what: 'the balance only went down',
          over: { journal: [entry(3, '2026-09-16', '940'), entry(1, '2026-09-10', '1000')] },
        },
        {
          what: 'the pay day is far off',
          over: { sources: [{ ...sourceDto, grossAmount: '340', payDays: [27] }] },
        },
      ])('is as on any other day where $what', async ({ over }) => {
        const w = await open({ ...early, ...over });
        expect(reason(w)).toBeUndefined();
        expect(w.find(line).exists()).toBe(false);
        expect(w.find('[data-testid="vessel-state"]').exists()).toBe(true);
      });

      /** The figure is there, and nothing that the journal could take back. */
      const waits = (w: ReturnType<typeof mountPage>) => {
        expect(at(w, 'vessel-headline')).toContain('250,00');
        expect(w.find(line).exists()).toBe(false);
        expect(at(w, 'vessel-pace')).toBe('7-й день из 30.');
        expect(w.get('[data-testid="vessel-state"]').classes()).toContain('invisible');
      };

      it('does not wait for the journal, and says nothing it may take back', async () => {
        const failed = mountPage(early, `/accounts/${ACCOUNT}/balances`);
        await flushPromises();
        waits(failed);
        inFlight = (path) => path.includes('/balances');
        waits(await open(early));
        inFlight = () => false;
        const w = await open({ ...early, journal: [entry(3, '2026-09-16', '940'), journal[2]!] });
        expect(at(w, 'vessel-pace')).toContain('меньше, чем по плану');
        expect(w.get('[data-testid="vessel-state"]').classes()).not.toContain('invisible');
      });

      it('says as little while a balance is newer than its journal: it was written without a connection', async () => {
        const [card] = early.accounts;
        const quiet = [entry(3, '2026-09-16', '980'), journal[2]!];
        waits(await open({ ...early, journal: quiet }));
        waits(
          await open({
            ...early,
            accounts: [{ ...card!, balanceRecordedAt: '2026-09-17T08:00:00.000Z' }],
            journal: [entry(3, '2026-09-16', '940'), journal[2]!],
          }),
        );
      });

      it('takes the day of a balance where the person is, and not in Greenwich', async () => {
        vi.stubEnv('TZ', 'Asia/Tokyo');
        try {
          const recordedAt = '2026-09-15T20:00:00.000Z';
          const [card] = early.accounts;
          const w = await open({
            ...early,
            accounts: [{ ...card!, balanceRecordedAt: recordedAt }],
            journal: [{ ...journal[0]!, recordedAt }, ...journal.slice(1)],
          });
          await w.get('[data-testid="vessel-pay-action"]').trigger('click');
          const { InflowSheet } = await import('../src/modules/income/index.js');
          expect(w.getComponent(InflowSheet).props('day')).toBe('2026-09-16');
        } finally {
          vi.unstubAllEnvs();
        }
      });

      it('says nothing while the journal of another account is not there: the money may be from it', async () => {
        const [card] = early.accounts;
        const [closed] = kept.snapshots;
        const both = {
          ...early,
          accounts: [card!, { ...card!, id: second, name: 'Cash', balance: '1000' }],
          snapshots: [
            {
              ...closed!,
              balances: [
                ...closed!.balances,
                { accountId: second, amount: '1000', currency: 'USD' },
              ],
            },
          ],
        };
        expect((await open(both)).find(line).exists()).toBe(true);
        const w = mountPage(both, `/accounts/${second}/balances`);
        await flushPromises();
        waits(w);
      });

      it('asks for no journal on an ordinary day', async () => {
        paths.length = 0;
        await open({ ...early, sources: [{ ...sourceDto, payDays: [27] }] });
        expect(paths.filter((path) => path.includes('/balances'))).toEqual([]);
      });

      it('is told by an amount, so the page is the same with and without it while they are hidden', async () => {
        stillClock(new Date('2026-09-17T09:00:00.000Z'));
        const plain = { ...early, journal: [] };
        const hidden = amountsSwitch(false);
        const [said, silent] = [await open(early), await open(plain)];
        expect(page(said)).not.toEqual(page(silent));
        hidden.value = true;
        await flushPromises();
        expect(page(said)).toEqual(page(silent));
        expect(said.find(line).exists()).toBe(false);
        hidden.value = false;
      });
    });

    it('does not say on the pay day that less has gone, whenever the balances are from', async () => {
      const before = [
        { ...account, balance: '950', balanceRecordedAt: '2026-09-16T08:00:00.000Z' },
      ];
      const paid = (day: number) =>
        open({ ...kept, accounts: before, sources: [{ ...sourceDto, payDays: [day] }] });
      const [due, plain] = [await paid(17), await paid(27)];
      expect(at(due, 'vessel-pace')).toBe('7-й день из 30.');
      expect(at(plain, 'vessel-pace')).toContain('меньше, чем по плану');
      expect(due.find('[data-testid="vessel-state"]').exists()).toBe(false);
      expect(plain.get('[data-testid="vessel-state"]').classes()).not.toContain('invisible');
    });

    it('counts a charge of today as still ahead, and says so', async () => {
      const due = { ...month, expenses: [{ ...rent, billingDay: 17 }] };
      /* 560 has gone, the rent of 500 maybe among it. */
      const w = await open({
        ...due,
        budgets: [{ ...groceries, monthlyLimit: '900' }],
        accounts: [{ ...account, balance: '440' }],
      });
      expect(at(w, 'vessel-charges')).toContain('$500');
      expect(at(w, 'vessel-due-today')).toContain('посчитаны как ещё не прошедшие');
      expect(w.find('[data-testid="vessel-uneven"]').exists()).toBe(false);
      /* The plan is exceeded only if it has not gone: that is no fact, and nothing helps before tomorrow. */
      const over = await open({ ...due, accounts: [{ ...account, balance: '440' }] });
      expect(reason(over)).toBe('mixed-days');
      expect(at(over, 'vessel-as-of')).toContain('Запишите остатки завтра');
      expect(over.find('[data-testid="vessel-action"]').exists()).toBe(false);
    });

    it('sets what has gone against the day of the balances, in words and on the glass', async () => {
      const w = await open({
        ...kept,
        accounts: [{ ...account, balance: '900', balanceRecordedAt: '2026-09-12T08:00:00.000Z' }],
      });
      expect(at(w, 'vessel-today')).toBe('по плану на 12 сентября');
      expect(at(w, 'vessel-pace')).toMatch(
        /^7-й день из 30\.\s+К 12 сентября ушло на .*\$\d+ больше, чем по плану$/,
      );
      expect(w.text()).not.toContain('по плану на сегодня');
    });

    it('says one thing of the pace in the word and in the sum, with Spends of later days (F8)', async () => {
      /* 700 of the 4200 by the balance of the 15th, and 690 had gone by then. */
      const { buildDashboard } = dashboard;
      const read = async (balance: string, spends: DashboardInput['spends']) => {
        const spy = vi
          .spyOn(dashboard, 'buildDashboard')
          .mockImplementation((input) => buildDashboard({ ...input, spends }));
        try {
          const w = await open({
            ...month,
            expenses: [],
            budgets: [{ ...groceries, monthlyLimit: '4200' }],
            accounts: [{ ...account, balance, balanceRecordedAt: '2026-09-15T08:00:00.000Z' }],
            snapshots: [
              { ...augustClosed, balances: [{ ...augustClosed.balances[0]!, amount: '9000' }] },
            ],
          });
          expect(spy).toHaveBeenCalled();
          const said = {
            state: w.get('[data-testid="dash-vessel"]').attributes('data-state'),
            word: at(w, 'vessel-state'),
            pace: at(w, 'vessel-pace').replace(/^7-й день из 30\.\s+/, ''),
            gone: at(w, 'vessel-gone').match(/\$\d+/)![0],
          };
          w.unmount();
          return said;
        } finally {
          spy.mockRestore();
        }
      };
      const spend = (amount: string, spentOn: string) => ({
        accountId: ACCOUNT,
        accountAmount: Money.of(amount, CurrencyRegistry.sample().get('USD')._unsafeUnwrap()),
        spentOn,
        knownAt: `${spentOn}T09:30:00.000Z`,
      });
      const kept = { state: 'ok', word: 'В плане' };
      const less = expect.stringMatching(/^К 15 сентября ушло на .*\$10 меньше, чем по плану$/);
      expect(await read('8310', [])).toEqual({ ...kept, pace: less, gone: '$690' });
      const ten = Array.from({ length: 10 }, (_, i) => spend('12', `2026-09-${16 + (i % 2)}`));
      expect(await read('8190', ten)).toEqual({ ...kept, pace: less, gone: '$810' });
      expect(await read('8190', [spend('120', '2026-09-15')])).toEqual({
        state: 'near',
        word: 'Близко к пределу',
        pace: expect.stringMatching(/^К 15 сентября ушло на .*\$110 больше, чем по плану$/),
        gone: '$810',
      });
    });

    it('explains a plan that is not the one on the Plan screen', async () => {
      /* Paid on the 5th and over on the 20th: no charge of it is left in this period. */
      const w = await open({
        ...kept,
        expenses: [
          rent,
          { ...rent, id: SRC, name: 'Gym', amount: '40', billingDay: 5, activeTo: '2026-09-20' },
        ],
      });
      expect(at(w, 'vessel-usual')).toMatch(
        /^План месяца .*\$850.*\. Здесь только списания с 11 сентября по 10 октября$/,
      );
      expect(w.get('[data-testid="vessel-usual"]').attributes('href')).toBe('/plan');
      expect((await open(kept)).find('[data-testid="vessel-usual"]').exists()).toBe(false);
    });
  });

  it('says what was put aside since the close and what the rates did', async () => {
    const more = await open({ ...month, accounts: [{ ...account, balance: '1200' }] });
    expect(at(more, 'dash-since')).toMatch(/^Отложено .*\+.*\$200Курсы.*с 10 сентября$/);
    /* Taken out it is another word, and not «put aside» with a minus. */
    const less = await open(month);
    expect(at(less, 'dash-since')).toMatch(/^Взято из отложенного [^−]*\$200Курсы.*с 10 сентября$/);
    expect(less.get('[data-testid="dash-taken"]').html()).not.toMatch(/text-(outflow|negative)/);
    /* Less than the screen can show is nothing, and nothing was taken. */
    const cent = await open({ ...month, accounts: [{ ...account, balance: '999.999' }] });
    expect(at(cent, 'dash-since')).toContain('Отложено');
  });

  it('says one change where the two cannot be told apart, and nothing before the first close', async () => {
    const legacy = await open({
      ...month,
      snapshots: [{ ...septemberLegacy, month: '2026-08', takenOn: null }],
    });
    expect(at(legacy, 'dash-since')).toMatch(/^Изменение .*\$9 200 ?с конца августа$/);
    const none = await open({ ...month, snapshots: [] });
    expect(none.find('[data-testid="dash-since"]').exists()).toBe(false);
  });

  describe('daily spending until payday', () => {
    const data = { ...month, snapshots: [], sources: [sourceDto] };
    const daily = '[data-testid="dash-daily"]';
    const details = '[data-testid="dash-spending"]';
    const other = {
      ...account,
      id: '34343434-3434-4343-8343-343434343434',
      currency: 'EUR',
      balance: '100',
    };
    it('shows the same number in the dial and title and labels the balance in display currency', async () => {
      const w = await open({ ...data, sources: [{ ...sourceDto, currency: 'EUR' }] });
      expect(w.get('.payday-days b').text()).toBe('8');
      expect(at(w, 'dash-days')).toContain('8 дней');
      expect(at(w, 'dash-payout')).toContain('€');
      expect(at(w, 'dash-daily')).toContain('$100,00');
      expect(at(w, 'dash-spending')).toMatch(
        /^Из .*\$800,00.*Самый давний остаток на.*17 сентября/,
      );
      expect(w.get(details).attributes('href')).toBe('/accounts/' + ACCOUNT);
    });
    it.each(['savings', 'archive'])('ignores a missing rate in %s', async (where) => {
      rateRows = [];
      const w = await open({
        ...data,
        accounts: [
          account,
          {
            ...other,
            isSpending: where === 'archive',
            archivedAt: where === 'archive' ? '2026-09-10T02:00:00Z' : null,
          },
        ],
      });
      expect(at(w, 'dash-daily')).toContain('$100,00');
      expect(at(w, 'dash-spending')).toContain('1 счёт для трат');
    });
    it('mentions charges from today through the eve of payday only', async () => {
      for (const [billingDay, applies] of [
        [16, false],
        [17, true],
        [24, true],
        [25, false],
        [null, false],
      ] as const) {
        const w = await open({ ...data, expenses: [{ ...expenseDto, billingDay }] });
        expect(at(w, 'dash-spending').includes('без вычета списаний'), String(billingDay)).toBe(
          applies,
        );
        expect(at(w, 'dash-daily')).toContain('$100,00');
      }
    });
    it('includes charges beyond the five weeks of the calendar after moving the payday', async () => {
      const w = await open({
        ...data,
        sources: [{ ...sourceDto, paidThrough: '2026-10-10' }],
        expenses: [{ ...expenseDto, activeFrom: '2026-10-01', billingDay: 24 }],
      });
      expect(at(w, 'dash-spending')).toContain('без вычета списаний');
    });
    it('keeps the presence of a balance private in the caption and its destination', async () => {
      const hidden = amountsSwitch(true);
      try {
        for (const extra of [[], [other]]) {
          const caption = async (first: unknown) => {
            const w = await open({ ...data, accounts: [first, ...extra] });
            return w.get(details).html();
          };
          const present = await caption(account);
          expect(
            await caption({
              ...account,
              balance: null,
              balanceDeclaredAt: null,
              balanceRecordedAt: null,
            }),
          ).toBe(present);
          expect(await caption({ ...account, balanceDeclaredAt: '2026-06-10T02:00:00Z' })).toBe(
            present,
          );
        }
      } finally {
        hidden.value = false;
      }
    });
    it('links straight to creating the first account and puts the pencil first in tab order', async () => {
      const w = await open({ ...data, accounts: [] });
      expect(w.get(details).attributes('href')).toBe('/accounts/new');
      expect(at(w, 'dash-spending')).toContain('Создайте счёт');
      expect(
        w.get('[data-testid="dash-calendar"]').findAll('button,a')[0]?.attributes('data-testid'),
      ).toBe('payday-settings');
    });
    it('shows the minor unit as an upper bound for very small debts', async () => {
      rateRows = [{ ...rates[0], value: '0.2' }];
      const w = await open({
        ...data,
        accounts: [{ ...other, kind: 'card', cardType: 'credit', balance: '-0.01' }],
      });
      expect(at(w, 'dash-debt')).toMatch(/Долг меньше.*\$0,01/);
      expect(w.find(daily).exists()).toBe(false);
    });
    it('uses the marked countdown including today, with no deduction for the plan or charges', async () => {
      vi.setSystemTime(new Date('2026-12-30T09:00:00Z'));
      const w = await open({
        ...data,
        sources: [{ ...sourceDto, payDays: [5], paidThrough: '2027-01-05' }],
        accounts: [{ ...account, balance: '3700' }],
      });
      expect(at(w, 'dash-days')).toBe('До зарплаты 37 дней');
      expect(w.get('[data-testid="dash-payday"] time').attributes('datetime')).toBe('2027-02-05');
      expect(at(w, 'dash-daily')).toMatch(/\$100,00\s*в день/);
      expect(at(w, 'dash-spending')).toContain('1 счёт для трат');
      expect(w.get(details).attributes('href')).toBe('/accounts/' + ACCOUNT);
    });
    it('converts only spending accounts, dates them by the oldest manual balance and links to the list', async () => {
      const w = await open({
        ...data,
        accounts: [
          account,
          { ...other, balanceDeclaredAt: '2026-08-19T12:00:00Z' },
          { ...account, id: SRC, archivedAt: '2026-09-10T02:00:00Z', balanceDeclaredAt: null },
          { ...account, id: profile.id, isSpending: false, balanceDeclaredAt: null },
        ],
      });
      expect(at(w, 'dash-daily')).toMatch(/\$115,00\s*в день/);
      expect(at(w, 'dash-spending')).toMatch(/\$920,00.*2 счёта для трат.*19 августа/);
      expect(at(w, 'dash-spending')).not.toContain('Обновить');
      expect(w.get(details).attributes('href')).toBe('/accounts');
    });
    it('offers the oldest account at thirty days even after a recent credit', async () => {
      const w = await open({
        ...data,
        accounts: [account, { ...other, balanceDeclaredAt: '2026-08-18T12:00:00Z' }],
      });
      expect(at(w, 'dash-spending')).toMatch(/18 августа.*Обновить/);
      expect(w.get(details).attributes('href')).toBe('/accounts/' + other.id);
    });
    it('does not present an unknown balance, a missing rate or an unmarked account as zero', async () => {
      const none = await open({ ...data, accounts: [{ ...account, isSpending: false }] });
      expect(at(none, 'dash-spending')).toContain('Расходный счёт');
      expect(none.get(details).attributes('href')).toBe('/accounts');
      const missing = await open({
        ...data,
        accounts: [account, { ...other, balance: null, balanceRecordedAt: null }],
      });
      expect(at(missing, 'dash-spending')).toContain('Запишите остаток');
      expect(missing.get(details).attributes('href')).toBe('/accounts/' + other.id);
      rateRows = [];
      const fx = await open({ ...data, accounts: [account, other] });
      expect(at(fx, 'dash-spending')).toContain('Нет курса');
      expect(fx.get(details).attributes('href')).toBe('/settings/rates');
      for (const w of [none, missing, fx]) expect(w.find(daily).exists()).toBe(false);
    });
    it('distinguishes an actual zero from a negative total', async () => {
      const zero = await open({ ...data, accounts: [{ ...account, balance: '0' }] });
      expect(at(zero, 'dash-daily')).toMatch(/\$0,00\s*в день/);
      const debt = await open({
        ...data,
        accounts: [{ ...account, kind: 'card', cardType: 'credit', balance: '-900' }, other],
      });
      expect(at(debt, 'dash-payday')).toMatch(/−\$780,00.*в минусе/i);
      expect(debt.find(daily).exists()).toBe(false);
      expect(at(debt, 'dash-spending')).not.toContain('780');
      expect(at(debt, 'dash-calendar')).not.toContain('в день');
    });
    it('has no divisor on payday or without a date', async () => {
      const today = await open({ ...data, sources: [{ ...sourceDto, payDays: [17] }] });
      expect(at(today, 'dash-days')).toBe('Зарплата сегодня');
      const none = await open({ ...data, sources: [{ ...sourceDto, payDays: [] }] });
      for (const w of [today, none])
        expect(w.find(details).exists() || w.find(daily).exists()).toBe(false);
    });
    it('reveals neither amount nor sign through the caption or accessible names', async () => {
      const hidden = amountsSwitch(false);
      try {
        const states = [];
        for (const balance of ['8642392', '-8642392', '0']) {
          const w = await open({
            ...data,
            accounts: [{ ...account, kind: 'card', cardType: 'credit', balance }],
          });
          const cal = w.get('[data-testid="dash-calendar"]');
          if (!hidden.value) {
            for (const value of ['8642392', '1080299'])
              expect(leaks(cal.element, [value])).toContain('text');
            hidden.value = true;
            await flushPromises();
          }
          for (const row of [daily, details])
            expect(w.get(row).get('.sr-only').text()).toContain('Сумма скрыта');
          expect(leaks(cal.element, ['8642392', '1080299'])).toEqual([]);
          states.push([
            norm(cal.text()),
            cal.findAll('[aria-label]').map((el) => el.attributes('aria-label')),
          ]);
        }
        expect(states[1]).toEqual(states[0]);
        expect(states[2]).toEqual(states[0]);
      } finally {
        hidden.value = false;
      }
    });
    it('uses the cached balance offline and turns at local midnight with the dial', async () => {
      const stop = keepToday();
      const client = appClient();
      try {
        const w = mountPage(data, undefined, client, 'en');
        await flushPromises();
        expect(at(w, 'dash-spending')).toContain('1 spending account');
        w.unmount();
        onlineManager.setOnline(false);
        const offline = mountPage(data, undefined, client, 'en');
        await flushPromises();
        expect(at(offline, 'dash-daily')).toMatch(/\$100\.00\s*a day/);
        vi.setSystemTime(new Date(2026, 8, 18, 0, 1));
        document.dispatchEvent(new Event('visibilitychange'));
        await flushPromises();
        expect(at(offline, 'dash-days')).toBe('7 days to payday');
        expect(at(offline, 'dash-daily')).toMatch(/\$114\.29\s*a day/);
        expect(at(offline, 'dash-spending')).toContain('Sep 17');
      } finally {
        stop();
      }
    });
    it('waits for the balances without inviting another spending account', async () => {
      inFlight = (path) => path === '/accounts';
      const w = await open(data);
      expect(w.find('[data-testid="dash-loading"]').exists()).toBe(true);
      expect(w.find(details).exists() || w.find(daily).exists()).toBe(false);
    });
  });

  describe('the calendar', () => {
    it('counts the days to the pay and shows what falls on a day', async () => {
      const w = await open({ ...month, sources: [sourceDto] });
      expect(at(w, 'dash-days')).toBe('До зарплаты 8 дней');
      expect(at(w, 'dash-daily')).toMatch(/\$100,00\s*в день/);
      expect(w.text().match(/в день/g)).toHaveLength(1);
      expect(at(w, 'dash-payday')).toContain('+$1 500');
      expect(at(w, 'dash-day')).toMatch(/^25 сентября ?Job.*\+\$1 500$/);
      const second = w.get('[data-testid="dash-day-2026-10-02"]');
      expect(norm(second.attributes('aria-label')!)).toBe('2 октября, Rent');
      await second.trigger('click');
      expect(second.attributes('aria-pressed')).toBe('true');
      expect(at(w, 'dash-day')).toMatch(/^2 октября ?Rent.*−\$500$/);
    });

    it('tells one charge from another by its picture, or by the first letter', async () => {
      const w = await open({
        ...month,
        expenses: [rent, { ...rent, id: SRC, name: 'Няня', billingDay: 3 }],
      });
      const cell = (day: string) => w.get(`[data-testid="dash-day-${day}"]`);
      expect(cell('2026-10-02').find('svg').exists()).toBe(true);
      expect(cell('2026-10-02').classes()).toContain('bg-outflow-cell');
      expect(cell('2026-10-03').find('svg').exists()).toBe(false);
      expect(cell('2026-10-03').text()).toBe('Н3');
      expect(cell('2026-10-03').attributes('aria-label')).toContain('Няня');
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
      expect(at(w, 'dash-saved-amount')).toContain('−$500');
      await block.get('button[aria-label="Изменение за июль"]').trigger('click');
      expect(at(w, 'dash-saved-amount')).toContain('+$1 000');
      expect(w.get('[data-testid="dash-results"]').attributes('href')).toBe(
        '/goals?tab=results#years',
      );
    });

    it('draws a month taken out as one: down from the zero, as long as its amount, in its own colour', async () => {
      const data = {
        ...month,
        snapshots: [
          sheetMonth('2026-06', '8000', 1),
          sheetMonth('2026-07', '9000', 2),
          sheetMonth('2026-08', '8500', 3),
        ],
      };
      const bars = (w: ReturnType<typeof mountPage>) =>
        w.findAll('[data-testid="dash-saved"] button [class*="rounded-md"][style]').map((b) => ({
          tone: b.classes().find((c) => /^bg-(positive|negative|line)$/.test(c)),
          height: Number.parseFloat((b.element as HTMLElement).style.height),
          bottom: Number.parseFloat((b.element as HTMLElement).style.bottom),
        }));
      amountsSwitch(false);
      const [put, taken] = bars(await open(data));
      expect(put).toMatchObject({ tone: 'bg-positive' });
      expect(taken).toMatchObject({ tone: 'bg-negative' });
      expect(put!.height).toBeCloseTo(taken!.height * 2, 3);
      expect(put!.bottom).toBeCloseTo(taken!.bottom + taken!.height, 3);

      amountsSwitch(true);
      const hidden = bars(await open(data));
      expect(hidden).toHaveLength(2);
      expect(hidden[0]).toEqual(hidden[1]);
      expect(hidden[0]!.tone).toBe('bg-line');
      amountsSwitch(false);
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

    const cards = (w: ReturnType<typeof mountPage>) => w.findAll('[data-testid="dash-card"]');
    it('lists the starred accounts, and those of the currency that is opened', async () => {
      const w = await open({ ...month, accounts: [account, euro] });
      expect(at(w, 'dash-currency-EUR')).toContain('60 %');
      expect(at(w, 'dash-currency-USD')).toContain('40 %');
      expect(cards(w)).toHaveLength(1);
      expect(rows(w)).toHaveLength(0);
      expect(cards(w)[0]!.text()).toContain('Card');
      expect(cards(w)[0]!.find('[data-slot=amount-sign]').exists()).toBe(false);
      const tile = w.get('[data-testid="dash-currency-EUR"]');
      await tile.trigger('click');
      expect(tile.attributes('aria-expanded')).toBe('true');
      expect(rows(w)[0]).toContain('Euro');
      await tile.trigger('click');
      expect(cards(w)[0]!.text()).toContain('Card');
    });

    it('distinguishes an unwritten balance from zero in an open currency until masked', async () => {
      const hidden = amountsSwitch(false);
      const w = await open({
        ...month,
        accounts: [
          { ...account, balance: null, balanceRecordedAt: null },
          { ...euro, currency: 'USD', balance: '0' },
        ],
      });
      await w.get('[data-testid="dash-currency-USD"]').trigger('click');
      expect(rows(w)[0]).toContain('Остаток не указан');
      expect(rows(w)[1]).toContain('0,00');
      try {
        hidden.value = true;
        await flushPromises();
        expect(rows(w)).toHaveLength(2);
        expect(rows(w).join('')).not.toMatch(/Остаток не указан|0,00/);
      } finally {
        hidden.value = false;
      }
    });

    it('shows the first six active accounts in order without stars', async () => {
      const plain = (n: number) =>
        Array.from({ length: n }, (_, i) => ({
          ...account,
          id: `4444444${i}-4444-4444-8444-444444444444`,
          name: `Account ${i}`,
          isPinned: false,
          sortOrder: i,
        }));
      expect(cards(await open({ ...month, accounts: plain(3) }))).toHaveLength(3);
      const archived = { ...account, archivedAt: '2026-06-01T00:00:00.000Z' };
      const w = await open({ ...month, accounts: [...plain(8).reverse(), archived] });
      expect(cards(w).map((c) => c.attributes('href'))).toEqual(
        plain(6).map((a) => '/accounts/' + a.id),
      );
      expect(w.get('[data-testid="dash-card-all"]').text()).toContain('ещё 2');
      expect(w.findAll('[data-testid="dash-strip"] a[tabindex="0"]')).toHaveLength(1);
      await cards(w)[0]!.trigger('keydown', { key: 'End' });
      expect(w.get('[data-testid="dash-card-all"]').attributes('tabindex')).toBe('0');
    });
    it('masks the amount and its sizing on the card, including a debt', async () => {
      const hidden = amountsSwitch(false);
      const w = await open({
        ...month,
        accounts: [
          {
            ...account,
            balance: '-8642391',
            kind: 'card',
            cardType: 'credit',
            cardLast4: '2491',
            cardNetwork: 'Visa',
            cardExpires: '2028-08-31',
            colorway: 'red',
          },
        ],
      });
      try {
        const card = cards(w)[0]!;
        expect(card.text()).toContain('2491');
        expect(card.text()).not.toMatch(/Visa|08.28/);
        expect(card.attributes('style')).toContain('--mm-card-hue: 29');
        expect(leaks(w.element, ['8642391'])).not.toEqual([]);
        hidden.value = true;
        await flushPromises();
        expect(leaks(w.element, ['8642391'])).toEqual([]);
        expect(w.find('[data-testid="dash-card-all"]').exists()).toBe(false);
      } finally {
        hidden.value = false;
      }
    });

    it.each([
      ['5', '5', '10 %'],
      ['0', '-1', '0 %'],
      ['-1', '-2', 'долг'],
      ['-1', null, '–'],
      [null, null, 'нет курса'],
      ['0.11', '0.12', '<1 %'],
      ['0.01', '0.99', '1 %'],
    ] as const)(
      'folds the remaining currencies (%s, %s) and opens them by code under the mask',
      async (a, b, part) => {
        const codes = ['USD', 'GBP', 'EUR', 'JPY', 'CAD'];
        // The first three hold exactly 99. A cent and 99 cents together are exactly 1%.
        const balances = ['69', '18', '10', a, b];
        connected = codes.map((code) => ({ ...currencies[0], code }));
        rateRows = codes
          .slice(1)
          .filter((_, i) => balances[i + 1] !== null)
          .map((base) => ({ ...rates[0], base, value: base === 'EUR' ? '1.2' : '1' }));
        const hidden = amountsSwitch(false);
        const w = await open({
          ...month,
          accounts: codes.map((currency, i) => ({
            ...account,
            id: `2929292${i}-2929-4292-8292-292929292929`,
            currency,
            balance: balances[i] ?? '1',
          })),
        });
        try {
          expect(at(w, 'dash-more')).toBe(part + ' Ещё 2');
          expect(w.findAll('[data-testid^="dash-currency-"]')).toHaveLength(3);
          await w.get('[data-testid="dash-more"]').trigger('click');
          expect(w.findAll('[data-testid^="dash-currency-"]')).toHaveLength(5);
          await w.get('[data-testid="dash-more"]').trigger('click');
          hidden.value = true;
          await flushPromises();
          expect(at(w, 'dash-more')).toContain('••');
          expect(
            w.findAll('[data-testid^="dash-currency-"]').map((x) => x.attributes('data-testid')),
          ).toEqual(['dash-currency-CAD', 'dash-currency-EUR', 'dash-currency-GBP']);
        } finally {
          hidden.value = false;
        }
      },
    );

    it('rounds the folded currencies on their own beside two shares under one percent', async () => {
      const codes = ['USD', 'GBP', 'EUR', 'JPY', 'CAD', 'CZK'];
      connected = codes.map((code) => ({ ...currencies[0], code }));
      rateRows = codes.slice(1).map((base) => ({ ...rates[0], base, value: '1' }));
      const w = await open({
        ...month,
        accounts: codes.map((currency, i) => ({
          ...account,
          id: `2929292${i}-2929-4292-8292-292929292929`,
          currency,
          balance: i ? '95' : '9525',
        })),
      });
      expect(at(w, 'dash-more')).toBe('3 % Ещё 3');
    });

    it('says shares that add up to a hundred', async () => {
      const third = (n: number, currency: string, balance: string) => ({
        ...euro,
        id: `2929292${n}-2929-4292-8292-292929292929`,
        currency,
        balance,
      });
      /* 745, 155 and 100 of a thousand: rounded one by one they are 75, 16 and 10. */
      rateRows = [
        ...rates,
        { base: 'GBP', quote: 'USD', value: '1', date: '2026-09-17', source: 'api' },
      ];
      connected = [...currencies, { ...currencies[0], code: 'GBP' }];
      const w = await open({
        ...month,
        accounts: [
          third(1, 'USD', '745'),
          third(2, 'GBP', '155'),
          { ...third(3, 'EUR', '83.3333333333'), balance: '83.33' },
        ],
      });
      const shares = ['USD', 'GBP', 'EUR'].map((c) =>
        Number(/(\d+) %/.exec(at(w, `dash-currency-${c}`))![1]),
      );
      expect(shares.reduce((a, b) => a + b, 0)).toBe(100);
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
