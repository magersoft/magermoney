import { leaks } from '@magermoney/ui/test/leaks';
import { amountsSwitch } from './fixtures/hidden-amounts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { createI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter } from 'vue-router';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';
import { API_KEY } from '../src/shared/api/use-api.js';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import ExpensesSegment from '../src/modules/expenses/ui/ExpensesSegment.vue';

const profile = {
  id: '22222222-2222-4222-8222-222222222222',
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

function mountSegment(
  expenses: unknown[],
  expensesStatus = 200,
  more: (string | { id: string; name: string; sortOrder: number })[] = [],
  budgets: unknown[] = [],
  display = profile.defaultCurrency,
  eurRate = rates[0]!.value,
  onMove?: (body: unknown) => void,
) {
  resetDisplayCurrency();
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/expenses/move') onMove?.(JSON.parse(String(init?.body)));
    if (path === '/budgets') return json(budgets);
    if (path === '/me') return json({ ...profile, defaultCurrency: display });
    if (path === '/me/currencies') return json(currencies);
    if (path.startsWith('/rates')) return json([{ ...rates[0], value: eurRate }]);
    if (path === '/expense-categories')
      return json([
        { id: CAT, name: 'Housing', icon: null, sortOrder: 0 },
        ...more.map((row) =>
          typeof row === 'string'
            ? { id: row, name: 'Food', icon: null, sortOrder: 1 }
            : { ...row, icon: null },
        ),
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
        createI18n({ legacy: false, locale: 'ru', messages: { ru, en } }),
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

  it('offers the same categories in the manager and move picker, without a second Other', async () => {
    const moved = vi.fn();
    const w = mountSegment([exp(A, { version: '1' })], 200, [], [], 'USD', '1.2', moved);
    try {
      await flushPromises();
      await w.get('[data-testid=categories]').trigger('click');
      const manager = w.get('[data-testid=category-manager]');
      expect(manager.text()).toContain('Прочее');
      expect(manager.text()).not.toContain('Остальное');
      await w.get('[data-testid=categories]').trigger('click');
      await w.get('[data-testid=expenses-select]').trigger('click');
      await w.get('input[type=checkbox]').setValue(true);
      const body = new DOMWrapper(document.body);
      const picker = body.get('[data-testid=move-target] select');
      const options = picker.findAll('option');
      expect(options.slice(1).map((o) => o.text())).toEqual([
        'Обязательные',
        'Housing',
        'Подписки',
        'Прочее',
        'Новая категория',
      ]);
      await picker.setValue(options[1]!.attributes('value'));
      expect(body.find('[data-testid=move-name]').exists()).toBe(false);
      expect(body.get('[data-testid=move-submit]').attributes('disabled')).toBeUndefined();
      expect(moved).not.toHaveBeenCalled();
      await body.get('[data-testid=move-panel] form').trigger('submit');
      await flushPromises();
      expect(moved).toHaveBeenCalledExactlyOnceWith({
        newCategory: 'Обязательные',
        items: [{ id: A, version: '1' }],
      });
    } finally {
      w.unmount();
    }
  });

  it.each([
    [999_999, true],
    [0, false],
  ] as const)(
    'offers sorting by total for the initial fixed rank %i only when needed',
    async (sortOrder, shown) => {
      const w = mountSegment([exp(A, { version: '1' })], 200, [
        { id: FOOD, name: 'Essentials', sortOrder },
      ]);
      try {
        await flushPromises();
        await w.get('[data-testid=categories]').trigger('click');
        const manager = w.get('[data-testid=category-manager]');
        const buttons = manager.findAll('button').map((b) => b.text());
        expect(buttons.includes('По сумме')).toBe(shown);
        expect(buttons).not.toContain('Обязательные');
        await w.get('[data-testid=categories]').trigger('click');
        await w.get('[data-testid=expenses-select]').trigger('click');
        const options = new DOMWrapper(document.body)
          .get('[data-testid=move-target] select')
          .findAll('option');
        expect(options.map((o) => o.text())).not.toContain('Обязательные');
        expect(options.filter((o) => o.attributes('value') === FOOD).map((o) => o.text())).toEqual([
          'Essentials',
        ]);
      } finally {
        w.unmount();
      }
    },
  );

  it('moves to an existing category by id when its name is typed in another case', async () => {
    const moved = vi.fn();
    const w = mountSegment([exp(A, { version: '1' })], 200, [FOOD], [], 'USD', '1.2', moved);
    try {
      await flushPromises();
      await w.get('[data-testid=expenses-select]').trigger('click');
      await w.get('input[type=checkbox]').setValue(true);
      const body = new DOMWrapper(document.body);
      await body.get('[data-testid=move-target] select').setValue('new');
      await body.get('[data-testid=move-name] input').setValue(' fOoD ');
      await body.get('[data-testid=move-panel] form').trigger('submit');
      await flushPromises();
      expect(moved).toHaveBeenCalledExactlyOnceWith({
        items: [{ id: A, version: '1', categoryId: FOOD }],
      });
    } finally {
      w.unmount();
    }
  });

  it('allocates the last cent in the visible headings and centre, leaving percentages exact', async () => {
    const w = mountSegment(
      [
        exp(A, { amount: '9.99', billingDay: 5 }),
        exp(B, { amount: '7.99', categoryId: FOOD }),
        exp(C, { amount: '4.99', categoryId: C }),
      ],
      200,
      [FOOD, C],
      [],
      'EUR',
      '1.0837',
    );
    await flushPromises();
    const shown = (key: string) =>
      w.get('[data-testid="' + key + '"] [data-slot=amount-integer]').text() +
      w.get('[data-testid="' + key + '"] [data-slot=amount-fraction]').text();
    const ids = [CAT, FOOD, C].map((id) => 'expenses-share-' + id);
    expect(shown('expenses-planned')).toBe('21,20');
    expect(ids.map(shown)).toEqual(['9,22', '7,37', '4,61']);
    expect(ids.map((id) => text(w, id).match(/\d+%/)?.[0])).toEqual(['43%', '35%', '22%']);
    await w.get('[data-testid="expenses-share-' + C + '"]').trigger('click');
    expect(shown('expenses-centre')).toBe('4,61');

    w.unmount();
  });

  it.each([2, 7, 13, 15])(
    'separates adjacent hues including the seam with %i categories',
    async (n) => {
      const ids = Array.from(
        { length: n },
        (_, i) => '11111111-1111-4111-8111-' + String(i).padStart(12, '0'),
      );
      const w = mountSegment(
        ids.map((id) => exp(id, { categoryId: id })),
        200,
        ids,
      );
      await flushPromises();
      const hues = w
        .findAll('[data-segment-id]')
        .map((a) => Number((a.element as SVGElement).style.getPropertyValue('--mm-segment-hue')));
      expect(hues).toHaveLength(n);
      for (const [i, h] of hues.entries()) {
        expect(h < 140 || h > 200).toBe(true);
        expect(h).not.toBe(hues[(i + 1) % n]);
      }
      w.unmount();
    },
  );

  it('dates the foreign expense in the total', async () => {
    const w = mountSegment([exp(A, { currency: 'EUR' })]);
    await flushPromises();
    expect(text(w, 'expenses-rate-note')).toMatch(/EUR.*17 сентября/);
    w.unmount();
  });

  it('shows a row per expense live this month, the planned total and no legacy marks', async () => {
    const w = mountSegment([
      exp(A, { isEssential: true }),
      exp(B, { amount: '120', period: 'yearly' }),
      exp(C, { activeTo: '2021-01-01' }),
    ]);
    await flushPromises();
    expect(w.findAll('[data-testid^="expense-row-"]')).toHaveLength(2);
    expect(text(w, 'expenses-planned')).toContain('110');
    expect(w.text()).not.toContain('из них обязательные');
    expect(text(w, `expense-row-${B}`)).toMatch(/Годовая.*10,00.*в месяц/);
    expect(text(w, `expense-row-${B}`)).not.toContain('120,00');
    expect(text(w, `expense-row-${A}`)).not.toContain('в месяц');
    expect(w.text()).not.toContain('1/12');
    expect(text(w, `expense-row-${A}`)).not.toContain('обязательный');
    expect(w.get(`[data-testid="expense-row-${A}"]`).attributes('href')).toBe(
      `/plan/expenses/${A}/edit`,
    );
    expect(w.find('[data-testid=expenses-rate-note]').exists()).toBe(false);

    const toggle = w.get('button[aria-controls="ended-expenses"]');
    expect(toggle.attributes('aria-expanded')).toBe('false');
    await toggle.trigger('click');
    expect(w.find(`[data-testid="expense-row-${C}"]`).exists()).toBe(true);
  });

  it('shows the same rounded twelfths as the category, including when converted', async () => {
    const annual = { period: 'yearly', currency: 'EUR', amount: '172.43' };
    for (const [display, total] of [
      ['EUR', '28,74'],
      ['USD', '34,49'],
    ] as const) {
      const w = mountSegment([exp(A, annual), exp(B, annual)], 200, [], [], display);
      await flushPromises();
      for (const id of [A, B]) {
        const row = w.get(`[data-testid="expense-row-${id}"]`);
        expect(row.get('.sr-only').text()).toContain('14,37');
        expect(row.text()).toContain('в месяц');
        expect(row.get('[aria-hidden=true]').text().includes('EUR')).toBe(display === 'USD');
      }
      expect(text(w, 'expenses-share-' + CAT)).toContain(total);
      expect(text(w, 'expenses-planned')).toContain(total);
      w.unmount();
    }
  });

  it('keeps the unit on future and ended rows and masks their amounts', async () => {
    const hidden = amountsSwitch();
    const annual = { period: 'yearly', amount: '9217477.44' };
    const w = mountSegment([
      exp(A, { ...annual, activeFrom: '2099-01-01' }),
      exp(B, { ...annual, activeTo: '2021-01-01' }),
    ]);
    try {
      await flushPromises();
      await w.get('[data-testid=expenses-ended-toggle]').trigger('click');
      for (const id of [A, B]) expect(text(w, 'expense-row-' + id)).toMatch(/768\s123,12.*в месяц/);
      expect(leaks(w.element, ['768123'])).not.toEqual([]);
      hidden.value = true;
      await flushPromises();
      expect(leaks(w.element, ['768123', '9217477'])).toEqual([]);
      expect(text(w, 'expense-row-' + A)).toMatch(/Сумма скрыта.*в месяц/);
    } finally {
      hidden.value = false;
      w.unmount();
    }
  });

  it('links the ring and collapsible blocks without filtering other categories', async () => {
    const w = mountSegment(
      [exp(A, { name: 'Rent' }), exp(B, { name: 'Bread', categoryId: FOOD, amount: '300' })],
      200,
      [FOOD],
      [
        {
          id: C,
          name: 'Bus',
          icon: null,
          currency: 'USD',
          monthlyLimit: '100',
          activeFrom: '2020-01-01',
          activeTo: null,
        },
      ],
    );
    await flushPromises();
    expect(text(w, 'expenses-planned')).toContain('400');
    expect(text(w, 'expenses-centre')).toContain('Всего расходов');
    expect(w.findAll('[data-segment-id]')).toHaveLength(2);
    expect(w.text()).not.toContain('Bus');
    expect(text(w, 'expenses-share-' + FOOD)).toContain('75%');
    const arc = w.get('[data-segment-id="' + FOOD + '"]');
    await arc.trigger('click');
    await flushPromises();
    expect(text(w, 'expenses-centre')).toContain('300');
    expect(w.findAll('[data-testid^="expense-row-"]')).toHaveLength(2);
    await w.get('[data-testid="expenses-fold-' + FOOD + '"]').trigger('click');
    expect(w.findAll('[data-testid^="expense-row-"]')).toHaveLength(1);
    await w.get('[data-testid="expenses-share-' + CAT + '"]').trigger('click');
    expect(w.get('[data-segment-id="' + CAT + '"]').attributes('data-active')).toBe('true');
    expect(w.find('[data-testid="expenses-share-limits"]').exists()).toBe(false);
    await w.get('[data-testid="expenses-month-next"]').trigger('click');
    await flushPromises();
    expect(text(w, 'expenses-planned')).toContain('400');
    expect(w.findAll('[data-segment-id]')).toHaveLength(2);
  });

  it('says there is no rate for a category instead of a zero', async () => {
    width(1440);
    const w = mountSegment(
      [
        exp(A, { name: 'Rent' }),
        exp(B, { name: 'Coin', categoryId: FOOD, currency: 'BTC', period: 'yearly', amount: '24' }),
      ],
      200,
      [FOOD],
    );
    await flushPromises();
    expect(text(w, `expenses-share-${FOOD}`)).toMatch(/Food.*нет курса/);
    expect(w.text()).toContain('Нет курса для: Coin');
    expect(text(w, `expense-row-${B}`)).toMatch(/Годовая.*2[,.]00.*в месяц/);
    expect(w.find('[data-testid="expenses-share-' + FOOD + '"] [data-amount]').exists()).toBe(
      false,
    );
    expect(w.findAll('[data-segment-id]')).toHaveLength(1);
  });

  it('closes a single arc without a gap', async () => {
    const w = mountSegment([exp(A, {})]);
    await flushPromises();
    expect(w.findAll('[data-segment-id]')).toHaveLength(1);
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
      w
        .get(`[data-testid="expense-row-${id}"] [data-slot="transaction-row-category"]`)
        .text()
        .replaceAll('\u00a0', ' ');

    it('omits the year for the next twelve months, even across New Year', async () => {
      const w = mountSegment([
        exp(A, { billingDay: 1, billingMonth: 1, period: 'yearly', isEssential: true }),
        exp(B, { billingDay: 1, activeFrom: '2027-03-01' }),
        exp(C, { billingDay: 2, activeFrom: '2027-03-02' }),
      ]);
      await flushPromises();
      expect(under(w, A)).toBe('Списание 1 января');
      expect(under(w, B)).not.toContain('2027');
      expect(under(w, C)).toContain('2 марта 2027');
    });

    it('keeps what starts later out of the sum, in a group that says when it starts and is charged', async () => {
      const w = mountSegment([
        exp(A, { name: 'Flat', amount: '800', billingDay: 5 }),
        exp(B, { name: 'Internet', amount: '40', billingDay: 5, activeFrom: '2026-03-14' }),
        exp(C, { name: 'Pool', billingDay: 1, activeFrom: '2026-05-01' }),
      ]);
      await flushPromises();
      expect(text(w, 'expenses-planned')).toContain('800,00');
      expect(w.find('[data-testid="expenses-done"]').exists()).toBe(false);
      expect(
        w.findAll('[data-testid="expenses-blocks"] [data-testid^="expense-row-"]'),
      ).toHaveLength(1);
      const later = w.get('[data-testid="expenses-later"]');
      expect(later.text()).toContain('Начнутся позже');
      expect(later.findAll('[data-testid^="expense-row-"]')).toHaveLength(2);
      expect(under(w, B)).toBe('Начнётся 14 марта · первое списание 5 апреля');
      expect(under(w, C)).toBe('Начнётся и спишется 1 мая');
    });

    it('keeps tomorrow out of this total and includes it next month', async () => {
      const w = mountSegment([
        exp(A, { name: 'Flat', amount: '800', billingDay: 5 }),
        exp(B, { name: 'Gym', amount: '55', billingDay: 2, activeFrom: '2026-03-02' }),
      ]);
      await flushPromises();
      expect(text(w, 'expenses-planned')).toContain('800,00');
      expect(text(w, 'expenses-later')).toContain('Gym');
      expect(under(w, A)).toBe('Списание 5 марта');
      await w.get('[data-testid="expenses-month-next"]').trigger('click');
      expect(text(w, 'expenses-planned')).toContain('855,00');
      expect(under(w, B)).toBe('Списание 2 апреля');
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

      expect(under(w, A)).toBe('до 10 марта');
      expect(under(w, B)).toBe('до 1 мая');
      expect(w.text()).not.toContain('Раз в год');
    });

    it('dates the first charge of what begins in another month after its day', async () => {
      const w = mountSegment([exp(A, { billingDay: 1, activeFrom: '2026-04-02' })]);
      await flushPromises();
      await w.get('[data-testid="expenses-month-next"]').trigger('click');
      expect(text(w, 'expenses-planned')).toContain('100,00');

      expect(under(w, A)).toBe('первое списание 1 мая');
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
      await w.get(`[data-testid="expenses-share-${FOOD}"]`).trigger('click');
      expect(text(w, 'expenses-centre')).toContain('Food');
      await w.get('[data-testid="expenses-month-next"]').trigger('click');
      await flushPromises();
      expect(text(w, 'expenses-centre')).not.toContain('Food');
      expect(w.findAll('[data-testid^="expense-row-"]')).toHaveLength(1);
    });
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
