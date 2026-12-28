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

  it('dates the foreign expense in the total', async () => {
    const w = mountSegment([exp(A, { currency: 'EUR' })]);
    await flushPromises();
    expect(text(w, 'expenses-rate-note')).toMatch(/EUR.*17 сентября/);
    w.unmount();
  });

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
    expect(text(w, `expense-row-${B}`)).toMatch(/120,00.*\$ 10,00 в месяц/);
    expect(text(w, `expense-row-${A}`)).toContain('Housing · обязательный');
    expect(w.get(`[data-testid="expense-row-${A}"]`).attributes('href')).toBe(
      `/plan/expenses/${A}/edit`,
    );
    expect(w.find('[data-testid=expenses-rate-note]').exists()).toBe(false);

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
      expect.stringMatching(/^Food −300,00/),
      expect.stringMatching(/^Housing −100,00/),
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
    expect(text(w, 'expenses-empty-month')).toBe('Сейчас ни один расход не действует.');
    expect(w.find('[data-testid="expenses-month-note"]').exists()).toBe(false);
    expect(w.find('[data-testid="left"]').exists()).toBe(true);

    const now = w.get('h2').text();
    await w.get('[data-testid="expenses-month-prev"]').trigger('click');
    expect(w.get('h2').text()).not.toBe(now);
    expect(w.find('[data-testid="left"]').exists()).toBe(false);
    /* The sum is that month's now, by a rule of its own, and says which. */
    expect(text(w, 'expenses-month-note')).toBe('Всё, что действует в этом месяце хотя бы день');
    expect(w.get('button[aria-controls="upcoming-expenses"]').text()).toBe('Начнутся позже · 1');
    expect(w.find(`[data-testid="expense-row-${A}"]`).exists()).toBe(false);
    await w.get('[data-testid="expenses-month-current"]').trigger('click');
    expect(w.get('h2').text()).toBe(now);
    expect(w.find('[data-testid="left"]').exists()).toBe(true);
  });

  describe('on 1 March', () => {
    beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-01T09:00:00') }));
    afterEach(() => vi.useRealTimers());
    const under = (w: ReturnType<typeof mountSegment>, id: string) =>
      w.get(`[data-testid="expense-row-${id}"] [data-slot="transaction-row-category"]`).text();

    it('keeps what starts later out of the sum, in a group that says when it starts and is charged', async () => {
      const w = mountSegment([
        exp(A, { name: 'Flat', amount: '800', billingDay: 5 }),
        exp(B, { name: 'Internet', amount: '40', billingDay: 5, activeFrom: '2026-03-14' }),
        exp(C, { name: 'Pool', billingDay: 1, activeFrom: '2026-05-01' }),
      ]);
      await flushPromises();
      expect(text(w, 'expenses-planned')).toContain('800,00');
      expect(w.find('[data-testid="expenses-done"]').exists()).toBe(false);
      expect(w.findAll('[data-testid="expenses-days"] [data-testid^="expense-row-"]')).toHaveLength(
        1,
      );
      const later = w.get('[data-testid="expenses-later"]');
      expect(later.text()).toContain('Начнутся позже');
      expect(later.findAll('[data-testid^="expense-row-"]')).toHaveLength(2);
      expect(under(w, B)).toBe('Начнётся 14 марта · первое списание 5 апреля');
      expect(under(w, C)).toBe('Начнётся и спишется 1 мая');
    });

    it('names tomorrow’s charge first though it starts tomorrow, and says the sum has it not', async () => {
      const w = mountSegment([
        exp(A, { name: 'Flat', amount: '800', billingDay: 5 }),
        exp(B, { name: 'Gym', amount: '55', billingDay: 2, activeFrom: '2026-03-02' }),
      ]);
      await flushPromises();
      expect(text(w, 'expenses-planned')).toContain('800,00');
      const days = w.findAll('[data-testid="expenses-days"] [data-testid^="expense-row-"]');
      expect(days.map((d) => d.attributes('data-testid'))).toEqual([
        `expense-row-${B}`,
        `expense-row-${A}`,
      ]);
      expect(under(w, B)).toBe('Пока не в сумме, начнётся 2 марта');
      expect(under(w, A)).toBe('Housing');
      expect(w.findAll(`[data-testid="expense-row-${B}"]`)).toHaveLength(1);
      expect(w.find('[data-testid="expenses-later"]').exists()).toBe(false);
      /* The sum of April has it. */
      await w.get('[data-testid="expenses-month-next"]').trigger('click');
      expect(text(w, 'expenses-planned')).toContain('855,00');
      expect(under(w, B)).toBe('Housing');
    });

    it('tells the dates of another month by today, not by that month', async () => {
      const w = mountSegment([
        exp(A, { billingDay: 5, activeTo: '2026-03-20' }),
        exp(B, { billingDay: 25, activeFrom: '2026-02-20' }),
        exp(C, { billingDay: 20, activeFrom: '2026-02-20' }),
      ]);
      await flushPromises();
      await w.get('[data-testid="expenses-month-next"]').trigger('click');
      await w.get('[data-testid="expenses-ended-toggle"]').trigger('click');
      expect(under(w, A)).toBe('Закончится 20 марта');
      for (let back = 0; back < 3; back++)
        await w.get('[data-testid="expenses-month-prev"]').trigger('click');
      await w.get('[data-testid="expenses-upcoming-toggle"]').trigger('click');
      expect(under(w, B)).toBe('Начался 20 февраля · первое списание 25 февраля');
      expect(under(w, C)).toBe('Начался и списался 20 февраля');
    });

    it('keeps the focus by the month when the button back to it goes', async () => {
      const w = mountSegment([exp(A, {})]);
      await flushPromises();
      await w.get('[data-testid="expenses-month-next"]').trigger('click');
      await w.get('[data-testid="expenses-month-current"]').trigger('click');
      await flushPromises();
      expect(document.activeElement).toBe(w.get('[data-testid="expenses-month-prev"]').element);
      w.unmount();
    });

    it('says «not charged again» only of what ends before its day, and until when', async () => {
      const w = mountSegment([
        exp(A, { name: 'Gym', billingDay: 20, activeTo: '2026-03-10' }),
        exp(B, {
          name: 'Domain',
          period: 'yearly',
          billingDay: 15,
          billingMonth: 6,
          activeTo: '2026-05-01',
        }),
      ]);
      await flushPromises();
      expect(w.get('[data-testid="expenses-done"]').text()).toContain('Больше не спишутся');
      expect(under(w, A)).toBe('Housing · до 10 марта');
      expect(under(w, B)).toBe('Housing · до 1 мая');
      expect(w.text()).not.toContain('Раз в год');
    });

    it('dates the first charge of what begins in another month after its day', async () => {
      const w = mountSegment([exp(A, { billingDay: 1, activeFrom: '2026-04-02' })]);
      await flushPromises();
      await w.get('[data-testid="expenses-month-next"]').trigger('click');
      expect(text(w, 'expenses-planned')).toContain('100,00');
      expect(w.get('[data-testid="expenses-first"]').text()).toContain('Спишутся позже');
      expect(under(w, A)).toBe('Housing · первое списание 1 мая');
      expect(w.find('[data-testid="expenses-done"]').exists()).toBe(false);
    });

    it.each([390, 1440])('lets a category go in a month that has none of it, at %i', async (px) => {
      width(px);
      const w = mountSegment(
        [
          exp(A, { name: 'Rent', billingDay: 5 }),
          exp(B, { name: 'Bread', billingDay: 6, categoryId: FOOD, activeTo: '2026-03-20' }),
        ],
        200,
        [FOOD],
      );
      await flushPromises();
      if (px < 1024) await w.get('[data-testid="expenses-filter"]').trigger('click');
      await w.get(`[data-testid="expenses-share-${FOOD}"]`).trigger('click');
      await flushPromises();
      expect(w.findAll('[data-testid^="expense-row-"]')).toHaveLength(1);
      await w.get('[data-testid="expenses-month-next"]').trigger('click');
      await flushPromises();
      expect(under(w, A)).toBe('Housing');
      expect(w.find('[data-testid="expenses-filter-reset"]').exists()).toBe(false);
      expect(w.find('[data-testid="expenses-empty-month"]').exists()).toBe(false);
      /* The other one is in both months, and stays picked. */
      await w.get('[data-testid="expenses-month-prev"]').trigger('click');
      await flushPromises();
      expect(w.findAll('[data-testid="expenses-days"] [data-testid^="expense-row-"]')).toHaveLength(
        2,
      );
      if (px < 1024) await w.get('[data-testid="expenses-filter"]').trigger('click');
      await w.get(`[data-testid="expenses-share-${CAT}"]`).trigger('click');
      await w.get('[data-testid="expenses-month-next"]').trigger('click');
      await flushPromises();
      expect(w.find('[data-testid="expenses-filter-reset"]').exists()).toBe(true);
    });
  });

  it('names the category picked over the list of a wide window, and lets it go from there', async () => {
    width(1440);
    const w = mountSegment(
      [exp(A, { name: 'Rent' }), exp(B, { name: 'Bread', categoryId: FOOD })],
      200,
      [FOOD],
    );
    await flushPromises();
    expect(w.find('[data-testid="expenses-filter-reset"]').exists()).toBe(false);
    const share = w.get(`[data-testid="expenses-share-${FOOD}"]`);
    await share.trigger('click');
    const reset = w.get('[data-testid="expenses-filter-reset"]');
    expect(reset.text()).toBe('Food');
    expect(reset.attributes('aria-label')).toBe('Food. Показать все категории');
    await reset.trigger('click');
    await flushPromises();
    expect(w.findAll('[data-testid^="expense-row-"]')).toHaveLength(2);
    expect(w.find('[data-testid="expenses-filter-reset"]').exists()).toBe(false);
    /* The button is gone, and the focus is not lost with it. */
    expect(document.activeElement).toBe(share.element);
    w.unmount();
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
