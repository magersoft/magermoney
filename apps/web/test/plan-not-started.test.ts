import type { Component } from 'vue';
import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import BudgetFormPage from '../src/modules/budgets/ui/BudgetFormPage.vue';
import ExpenseFormPage from '../src/modules/expenses/ui/ExpenseFormPage.vue';
import IncomeSourcePage from '../src/modules/income/ui/IncomeSourcePage.vue';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import { sourceDto } from './fixtures/income.js';
import { apiOf, json, mountAt } from './fixtures/income-mount.js';

/**
 * «Завершить сегодня» sets today as the last day. Of what has not started that
 * is a last day before the first, which the server always refuses.
 */
const ID = '33333333-3333-4333-8333-333333333333';
const CAT = '22222222-2222-4222-8222-222222222222';
const record = {
  ...sourceDto,
  id: ID,
  icon: null,
  monthlyLimit: '600',
  categoryId: CAT,
  amount: '100',
  period: 'monthly',
  billingDay: null,
  billingMonth: null,
  isEssential: false,
};
const SCREENS: [string, Component, string, string, string, string][] = [
  [
    'a budget',
    BudgetFormPage,
    '/budgets',
    `/plan/budgets/${ID}/edit`,
    'budget-end',
    'budget-delete',
  ],
  [
    'an expense',
    ExpenseFormPage,
    '/expenses',
    `/plan/expenses/${ID}/edit`,
    'expense-end',
    'expense-delete',
  ],
  [
    'a source',
    IncomeSourcePage,
    '/income-sources',
    `/plan/income/${ID}`,
    'source-end',
    'source-delete',
  ],
];

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-27T09:00:00') }));
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('«Завершить сегодня»', () => {
  it.each(SCREENS)(
    'is offered of %s from its first day on',
    async (_, screen, list, at, end, del) => {
      const offered: Record<string, boolean> = {};
      for (const activeFrom of ['2026-12-26', '2026-12-27', '2026-12-28']) {
        resetDisplayCurrency();
        const api = apiOf((path) => {
          if (path === list) return json([{ ...record, activeFrom, activeTo: null }]);
          if (path === '/expense-categories')
            return json([{ id: CAT, name: 'Home', icon: null, sortOrder: 0 }]);
          return undefined;
        });
        const { wrapper } = await mountAt(screen, at, api);
        await flushPromises();
        expect(wrapper.find(`[data-testid="${del}"]`).exists()).toBe(true);
        offered[activeFrom] = wrapper.find(`[data-testid="${end}"]`).exists();
        wrapper.unmount();
      }
      expect(offered).toEqual({ '2026-12-26': true, '2026-12-27': true, '2026-12-28': false });
    },
  );
});
