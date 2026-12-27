import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { createI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter } from 'vue-router';
import ru from '../src/locales/ru.json';
import { API_KEY } from '../src/shared/api/use-api.js';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import ExpensesSegment from '../src/modules/expenses/ui/ExpensesSegment.vue';

const profile = {
  id: 'u',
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
];
const rates = [{ base: 'EUR', quote: 'USD', value: '1.2', date: '2026-09-17', source: 'api' }];
const CAT = '22222222-2222-4222-8222-222222222222';
const exp = (id: string, over: object) => ({
  id,
  categoryId: CAT,
  name: id,
  amount: '100',
  currency: 'USD',
  period: 'monthly',
  billingDay: null,
  billingMonth: null,
  isEssential: false,
  activeFrom: '2020-01-01',
  activeTo: null,
  ...over,
});
const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

function mountSegment(expenses: unknown[], expensesStatus = 200, more: string[] = []) {
  resetDisplayCurrency();
  const fetch = vi.fn(async (path: string) => {
    if (path === '/me') return json(profile);
    if (path === '/me/currencies') return json(currencies);
    if (path.startsWith('/rates')) return json(rates);
    if (path === '/expense-categories')
      return json([
        { id: CAT, name: 'Housing', icon: null, sortOrder: 0 },
        ...more.map((id) => ({ id, name: 'Food', icon: null, sortOrder: 1 })),
      ]);
    return new Response(JSON.stringify(expenses), {
      status: expensesStatus,
      headers: { 'content-type': 'application/json' },
    });
  });
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: ExpensesSegment },
      { path: '/plan/expenses/new', name: 'expense-new', component: { template: '<div />' } },
      { path: '/plan/expenses/:id/edit', name: 'expense-edit', component: { template: '<div />' } },
    ],
  });
  return mount(ExpensesSegment, {
    attachTo: document.body,
    slots: { remainder: '<p data-testid="left" />' },
    global: {
      plugins: [
        [
          VueQueryPlugin,
          { queryClient: new QueryClient({ defaultOptions: { queries: { retry: false } } }) },
        ],
        createI18n({ legacy: false, locale: 'ru', messages: { ru } }),
        router,
      ],
      provide: { [API_KEY as unknown as string]: { fetch } },
      stubs: { Motion: { template: '<div><slot /></div>' } },
    },
  });
}

/** happy-dom is a wide window until it is told otherwise. */
const width = (px: number) =>
  (
    window as unknown as { happyDOM: { setViewport(v: { width: number }): void } }
  ).happyDOM.setViewport({ width: px });
beforeEach(() => width(390));
afterEach(() => {
  width(1024);
  document.body.innerHTML = '';
});

describe('ExpensesSegment', () => {
  const A = '11111111-1111-4111-8111-111111111111';
  const B = '33333333-3333-4333-8333-333333333333';
  const C = '44444444-4444-4444-8444-444444444444';

  const text = (w: ReturnType<typeof mountSegment>, id: string) =>
    w.get(`[data-testid="${id}"]`).text().replace(/\s/g, ' ');
  const FOOD = '55555555-5555-4555-8555-555555555555';

  it('shows a row per expense live this month, the planned total and the essential total', async () => {
    const w = mountSegment([
      exp(A, { isEssential: true }),
      exp(B, { amount: '120', period: 'yearly' }),
      exp(C, { activeTo: '2021-01-01' }),
    ]);
    await flushPromises();
    expect(w.findAll('[data-testid^="expense-row-"]')).toHaveLength(2);
    expect(text(w, 'expenses-planned')).toContain('110');
    expect(text(w, 'expenses-essential')).toContain('100');
    /* The row says what will be charged, and under it what the total counts of it. */
    expect(text(w, `expense-row-${B}`)).toMatch(/120,00.*10,00.* в месяц/);
    expect(text(w, `expense-row-${A}`)).toContain('Housing · обязательный');
    expect(w.get(`[data-testid="expense-row-${A}"]`).attributes('href')).toBe(
      `/plan/expenses/${A}/edit`,
    );
    expect(text(w, 'expenses-rate-note')).toContain('Курсы на');

    const toggle = w.get('button[aria-controls="ended-expenses"]');
    expect(toggle.attributes('aria-expanded')).toBe('false');
    await toggle.trigger('click');
    expect(w.find(`[data-testid="expense-row-${C}"]`).exists()).toBe(true);
  });

  it('lists what is charged next, day by day, over what has no day', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-27T09:00:00') });
    const w = mountSegment([
      exp(A, { name: 'Rent', billingDay: 1 }),
      exp(B, { name: 'Cloud', billingDay: 28 }),
      exp(C, { name: 'Cash' }),
    ]);
    await flushPromises();
    expect(w.get('h2').text()).toBe('Расходы за декабрь');
    expect(
      w.findAll('[data-testid="expenses-days"] time').map((t) => t.attributes('datetime')),
    ).toEqual(['2026-12-28', '2027-01-01']);
    expect(
      w.findAll('[data-testid^="expense-row-"]').map((r) => r.attributes('data-testid')),
    ).toEqual([B, A, C].map((id) => `expense-row-${id}`));
    vi.useRealTimers();
  });

  it('says the shares of the categories once: in one line that opens, and in no ring', async () => {
    const w = mountSegment(
      [exp(A, { name: 'Rent' }), exp(B, { name: 'Bread', categoryId: FOOD, amount: '300' })],
      200,
      [FOOD],
    );
    await flushPromises();
    expect(w.find('[data-slot="donut"]').exists()).toBe(false);
    expect(w.find('[data-testid="expenses-shares"]').exists()).toBe(false);
    const line = w.get('[data-testid="expenses-filter"]');
    expect(line.text()).toBe('Все категории');
    expect(line.attributes('aria-expanded')).toBe('false');

    await line.trigger('click');
    const shares = w.findAll('[data-testid="expenses-shares"] button');
    /* Largest first, each a part of the whole month. */
    expect(shares.map((b) => b.text().replace(/\s/g, ' '))).toEqual([
      expect.stringMatching(/^Food 300,00/),
      expect.stringMatching(/^Housing 100,00/),
    ]);
    expect(
      shares.map((b) => b.get('[data-slot="progress-rule"]').attributes('aria-valuenow')),
    ).toEqual(['75', '25']);
  });

  it('keeps the list to the category picked, says which in the line, and lets it go', async () => {
    const w = mountSegment(
      [exp(A, { name: 'Rent' }), exp(B, { name: 'Bread', categoryId: FOOD })],
      200,
      [FOOD],
    );
    await flushPromises();
    await w.get('[data-testid="expenses-filter"]').trigger('click');
    await w.get(`[data-testid="expenses-share-${FOOD}"]`).trigger('click');
    await flushPromises();
    expect(
      w.findAll('[data-testid^="expense-row-"]').map((r) => r.attributes('data-testid')),
    ).toEqual([`expense-row-${B}`]);
    expect(text(w, 'expenses-filter')).toContain('Food');
    expect(w.find('[data-testid="expenses-shares"]').exists()).toBe(false);
    expect(document.activeElement).toBe(w.get('[data-testid="expenses-filter"]').element);

    await w.get('[data-testid="expenses-filter-reset"]').trigger('click');
    await flushPromises();
    expect(w.findAll('[data-testid^="expense-row-"]')).toHaveLength(2);
    expect(w.find('[data-testid="expenses-filter-reset"]').exists()).toBe(false);
    expect(document.activeElement).toBe(w.get('[data-testid="expenses-filter"]').element);
    w.unmount();
  });

  it('leaves the shares open beside the list on a wide window, and a second press lets go', async () => {
    width(1440);
    const w = mountSegment(
      [exp(A, { name: 'Rent' }), exp(B, { name: 'Bread', categoryId: FOOD })],
      200,
      [FOOD],
    );
    await flushPromises();
    expect(w.find('[data-testid="expenses-filter"]').exists()).toBe(false);
    const share = () => w.get(`[data-testid="expenses-share-${FOOD}"]`);
    await share().trigger('click');
    expect(share().attributes('aria-pressed')).toBe('true');
    expect(w.findAll('[data-testid^="expense-row-"]')).toHaveLength(1);
    await share().trigger('click');
    expect(share().attributes('aria-pressed')).toBe('false');
    expect(w.findAll('[data-testid^="expense-row-"]')).toHaveLength(2);
  });

  it('says there is no rate for a category instead of a zero', async () => {
    width(1440);
    const w = mountSegment(
      [exp(A, { name: 'Rent' }), exp(B, { name: 'Coin', categoryId: FOOD, currency: 'BTC' })],
      200,
      [FOOD],
    );
    await flushPromises();
    expect(text(w, `expenses-share-${FOOD}`)).toBe('Food нет курса');
    expect(w.text()).toContain('Нет курса для: Coin');
  });

  it('offers no choice of one category', async () => {
    const w = mountSegment([exp(A, {})]);
    await flushPromises();
    expect(w.find('[data-testid="expenses-filter"]').exists()).toBe(false);
  });

  it('pages to another month and back, and stands what is left by the current one only', async () => {
    const w = mountSegment([exp(A, { activeFrom: '2099-01-01' })]);
    await flushPromises();
    expect(w.find('[data-testid="expenses-empty-month"]').exists()).toBe(true);
    expect(w.get('button[aria-controls="upcoming-expenses"]').text()).toContain('Начнутся позже');
    expect(w.find('[data-testid="left"]').exists()).toBe(true);

    const now = w.get('h2').text();
    await w.get('[data-testid="expenses-month-prev"]').trigger('click');
    expect(w.get('h2').text()).not.toBe(now);
    expect(w.find('[data-testid="left"]').exists()).toBe(false);
    await w.get('[data-testid="expenses-month-current"]').trigger('click');
    expect(w.get('h2').text()).toBe(now);
    expect(w.find('[data-testid="left"]').exists()).toBe(true);
  });

  it('says the list did not load instead of showing an empty plan', async () => {
    const w = mountSegment([], 500);
    await flushPromises();
    expect(w.find('[data-testid="expenses-empty"]').exists()).toBe(false);
    expect(w.get('[data-testid="expenses-error"]').text()).toContain('расходы');
  });

  it('offers to add the first expense when there are none', async () => {
    const w = mountSegment([]);
    await flushPromises();
    expect(w.get('[data-testid="expenses-empty"]').text()).toContain('Пока ни одного расхода');
  });
});
