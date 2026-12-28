import { describe, expect, it } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import BudgetsSegment from '../src/modules/budgets/ui/BudgetsSegment.vue';
import { apiOf, json, mountAt } from './fixtures/income-mount.js';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';

const EUR_TO_USD = [{ base: 'EUR', quote: 'USD', value: '1.2', date: '2026-09-17', source: 'api' }];
/** Amounts group thousands with a no-break space. */
const norm = (text: string) => text.replace(/\s/g, ' ');
const budget = (id: string, over: object = {}) => ({
  id,
  name: id,
  icon: null,
  monthlyLimit: '100',
  currency: 'USD',
  activeFrom: '2020-01-01',
  activeTo: null,
  ...over,
});

const mountSegment = (budgets: unknown[], status = 200) => {
  resetDisplayCurrency();
  return mountAt(
    BudgetsSegment,
    '/plan',
    apiOf((path) => {
      if (path.startsWith('/rates')) return json(EUR_TO_USD);
      if (path === '/budgets') return json(budgets, status);
      return undefined;
    }),
  );
};

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';

describe('BudgetsSegment', () => {
  it('lists current budgets and totals their limits in the display currency', async () => {
    const { wrapper } = await mountSegment([
      budget(A, { monthlyLimit: '1000', currency: 'EUR' }),
      budget(B),
      budget(C, { activeTo: '2021-01-01' }),
    ]);
    await flushPromises();
    expect(wrapper.findAll('[data-testid^="budget-row-"]')).toHaveLength(2);
    /* The profile counts in euros: 1 000 EUR + 100 USD at 1 EUR = 1.2 USD. */
    expect(norm(wrapper.get('[data-testid="budgets-total"]').text())).toContain('€1 083,33');
    const row = wrapper.get(`[data-testid="budget-row-${A}"]`);
    expect(norm(row.text())).toContain('€1 000,00');
    expect(row.text()).not.toContain('EUR');
    /* Its own currency, because it is not the one the screen counts in. */
    expect(wrapper.get(`[data-testid="budget-row-${B}"]`).text()).toContain('USD');
    expect(row.attributes('href')).toBe(`/plan/budgets/${A}/edit`);
    expect(wrapper.get('[data-testid="budgets-rate-note"]').text()).toMatch(/EUR.*17 сентября/);

    const toggle = wrapper.get('[data-testid="budgets-ended-toggle"]');
    expect(toggle.attributes('aria-expanded')).toBe('false');
    await toggle.trigger('click');
    expect(wrapper.find(`[data-testid="budget-row-${C}"]`).exists()).toBe(true);
    wrapper.unmount();
  });

  it('is the breakdown itself: every limit once, the largest first, with no ring beside it', async () => {
    const { wrapper } = await mountSegment([
      budget(C, { name: 'Монета', currency: 'BTC' }),
      budget(B, { name: 'Такси', monthlyLimit: '120' }),
      budget(A, { name: 'Продукты', icon: '🛒', monthlyLimit: '1000', currency: 'EUR' }),
    ]);
    await flushPromises();
    expect(wrapper.find('[data-slot="donut"]').exists()).toBe(false);
    expect(
      wrapper.findAll('[data-testid^="budget-row-"]').map((r) => r.attributes('data-testid')),
    ).toEqual([A, B, C].map((id) => `budget-row-${id}`));
    expect(norm(wrapper.get('[data-testid="budgets-total"]').text())).toContain('€1 100,00');
    expect(wrapper.text()).toContain('Нет курса для: Монета');
    expect(wrapper.text()).not.toMatch(/потрачено/i);
    wrapper.unmount();
  });

  it('says there are no limits now when all of them have ended', async () => {
    const { wrapper } = await mountSegment([budget(A, { activeTo: '2021-01-01' })]);
    await flushPromises();
    expect(wrapper.get('[data-testid="budgets-none-now"]').text()).toBe('Лимитов пока нет');
    wrapper.unmount();
  });

  it('shows each row as the name and the limit, with no bar and no zero spent', async () => {
    const { wrapper } = await mountSegment([
      budget(A, { name: 'Продукты', icon: '🛒', monthlyLimit: '250', currency: 'EUR' }),
      budget(B, { name: 'Такси' }),
    ]);
    await flushPromises();
    const row = wrapper.get(`[data-testid="budget-row-${A}"]`);
    expect(row.text()).toContain('Продукты');
    expect(norm(row.text())).toContain('€250,00');
    expect(row.find('[data-slot="category-row-bar"]').exists()).toBe(false);
    expect(row.find('[data-slot="category-row-pair"]').exists()).toBe(false);
    expect(norm(row.text())).not.toMatch(/(^|\s)0(,00)?\s*(\/|из)/);
    /* The rows are the list's items, so a screen reader counts the categories. */
    const items = [...wrapper.get('[data-slot="row-group-list"]').element.children];
    expect(items.map((el) => el.tagName)).toEqual(['LI', 'LI']);
    /* The emoji sits in the row's icon; a budget without one has no empty circle. */
    expect(row.get('[data-slot="transaction-row-icon"]').text()).toBe('🛒');
    expect(
      wrapper
        .get(`[data-testid="budget-row-${B}"]`)
        .find('[data-slot="transaction-row-icon"]')
        .exists(),
    ).toBe(false);
    wrapper.unmount();
  });

  it('keeps a budget that has not started in a group of its own, with its day, and out of the total', async () => {
    const { wrapper } = await mountSegment([
      budget(A, { name: 'Отпуск', monthlyLimit: '600', activeFrom: '2099-01-01' }),
      budget(B, { currency: 'EUR' }),
    ]);
    await flushPromises();
    expect(norm(wrapper.get('[data-testid="budgets-total"]').text())).toContain('€100,00');
    const later = wrapper.get('[data-testid="budgets-later"]');
    expect(later.text()).toContain('Начнутся позже');
    expect(norm(later.get(`[data-testid="budget-row-${A}"]`).text())).toContain(
      'Начнётся 1 января 2099',
    );
    expect(later.find(`[data-testid="budget-row-${B}"]`).exists()).toBe(false);
    wrapper.unmount();
  });

  it('says the list did not load instead of showing an empty plan', async () => {
    const { wrapper } = await mountSegment([], 500);
    await flushPromises();
    expect(wrapper.find('[data-testid="budgets-empty"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="budgets-error"]').text()).toContain('бюджеты');
    wrapper.unmount();
  });

  it('offers to add the first budget when there are none', async () => {
    const { wrapper } = await mountSegment([]);
    await flushPromises();
    expect(wrapper.get('[data-testid="budgets-empty"]').text()).toContain('Пока ни одного бюджета');
    expect(wrapper.get('[data-testid="budgets-add"]').attributes('href')).toBe('/plan/budgets/new');
    wrapper.unmount();
  });
});

/**
 * The spend placeholders are gone for good (ADR 0019), so their keys must not
 * come back in either locale, and nothing under `budgets` may promise a figure
 * that arrives later.
 */
describe('budgets copy', () => {
  const locales = { ru, en } as const;
  const leaves = (node: unknown, prefix = ''): [string, string][] =>
    typeof node === 'string'
      ? [[prefix, node]]
      : Object.entries((node ?? {}) as Record<string, unknown>).flatMap(([k, v]) =>
          leaves(v, prefix ? `${prefix}.${k}` : k),
        );

  it.each(Object.keys(locales) as (keyof typeof locales)[])(
    'has no spend placeholder in %s',
    (code) => {
      const budgets = leaves(locales[code].budgets, 'budgets');
      const keys = budgets.map(([k]) => k);
      expect(keys).not.toContain('budgets.spentOf');
      expect(keys).not.toContain('budgets.spendNote');
      expect(keys).not.toContain('budgets.over');
      const promises = budgets.filter(([, v]) =>
        /закроете месяц|появится|пока везде ноль|close the month|arrives|until then/i.test(v),
      );
      expect(promises).toEqual([]);
    },
  );
});
