import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import ru from '../src/locales/ru.json';
import { leaks } from '@magermoney/ui/test/leaks';
import type { Component } from 'vue';
import AccountFormPage from '../src/modules/accounts/ui/AccountFormPage.vue';
import AssetFormPage from '../src/modules/assets/ui/AssetFormPage.vue';
import BudgetFormPage from '../src/modules/budgets/ui/BudgetFormPage.vue';
import ExpenseFormPage from '../src/modules/expenses/ui/ExpenseFormPage.vue';
import GoalFormPage from '../src/modules/goals/ui/GoalFormPage.vue';
import IncomeSourceFormPage from '../src/modules/income/ui/IncomeSourceFormPage.vue';
import { amountsSwitch, page, stillClock } from './fixtures/hidden-amounts.js';
import { acc, apiOf, json, mountAt } from './fixtures/income-mount.js';
import { sourceDto } from './fixtures/income.js';

/**
 * An entity being changed while amounts are hidden (TASK-116): its form shows
 * no amount, and nothing on it depends on what the amount is.
 */
const ID = '11111111-1111-4111-8111-111111111111';
const SMALL = '7654321.09';
const LARGE = '98765432.1';

const period = { activeFrom: '2026-01-01', activeTo: null };
const thing = { id: ID, name: 'Thing', currency: 'USD', icon: null, color: null, archivedAt: null };
const category = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Home',
  icon: null,
  color: null,
  sortOrder: 0,
  archivedAt: null,
};
const forms: { path: string; list: string; screen: Component; row: (amount: string) => object }[] =
  [
    {
      path: `/accounts/${ID}/edit`,
      list: '/accounts',
      screen: AccountFormPage,
      row: (amount) => acc(ID, 'USD', { balance: amount, note: `Осталось ${amount}` }),
    },
    {
      path: `/plan/income/${ID}/edit`,
      list: '/income-sources',
      screen: IncomeSourceFormPage,
      row: (amount) => ({ ...sourceDto, grossAmount: amount, netMonthly: amount }),
    },
    {
      path: `/plan/expenses/${ID}/edit`,
      list: '/expenses',
      screen: ExpenseFormPage,
      row: (amount) => ({
        id: ID,
        categoryId: '22222222-2222-4222-8222-222222222222',
        name: 'Rent',
        amount,
        currency: 'USD',
        period: 'monthly',
        billingDay: null,
        billingMonth: null,
        isEssential: false,
        ...period,
      }),
    },
    {
      path: `/plan/budgets/${ID}/edit`,
      list: '/budgets',
      screen: BudgetFormPage,
      row: (amount) => ({
        id: ID,
        name: 'Food',
        icon: null,
        monthlyLimit: amount,
        currency: 'USD',
        ...period,
      }),
    },
    {
      path: `/goals/${ID}/edit`,
      list: '/goals',
      screen: GoalFormPage,
      row: (amount) => ({
        ...thing,
        targetAmount: amount,
        targetDate: null,
        achievedAt: null,
        sortOrder: 0,
      }),
    },
    {
      path: `/assets/${ID}/edit`,
      list: '/assets',
      screen: AssetFormPage,
      row: (amount) => ({
        ...thing,
        purchasePrice: amount,
        countsInTotal: false,
        acquiredOn: null,
        value: amount,
        valuedOn: '2026-01-01',
      }),
    },
  ];

afterEach(() => {
  amountsSwitch();
  document.body.innerHTML = '';
});

describe.each(forms)('$path while amounts are hidden', ({ path, list, screen, row }) => {
  const open = async (amount: string) => {
    const { wrapper } = await mountAt(
      screen,
      path,
      apiOf((p) => (p.split('?')[0] === list ? json([row(amount)]) : undefined)),
    );
    await flushPromises();
    expect(wrapper.find('form').exists()).toBe(true);
    return wrapper;
  };

  it('shows the amount only once it is asked for', async () => {
    const hidden = amountsSwitch();
    const wrapper = await open(SMALL);
    /* The search does find it while it is shown, or finding nothing proves nothing. */
    expect(leaks(document, [SMALL])).not.toEqual([]);
    hidden.value = true;
    await flushPromises();
    expect(leaks(document, [SMALL])).toEqual([]);
    expect(wrapper.find('[data-testid="form-note"] textarea').exists()).toBe(false);
    wrapper.unmount();
  });

  it('takes the words of a refusal over amounts away with them', async () => {
    const hidden = amountsSwitch();
    const { wrapper } = await mountAt(
      screen,
      path,
      apiOf((p, init) => {
        if (init?.method && init.method !== 'GET')
          return json({ code: 'INSUFFICIENT_FUNDS', message: 'no' }, 422);
        if (p.startsWith('/expense-categories')) return json([category]);
        return p.split('?')[0] === list ? json([row(SMALL)]) : undefined;
      }),
    );
    await flushPromises();
    await wrapper.get('form [data-testid$="-name"] input').setValue('Моё');
    await wrapper.get('form').trigger('submit');
    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="form-words"] [role="alert"]').text()).toBe(
        ru.errors.insufficientFunds,
      ),
    );
    hidden.value = true;
    await flushPromises();
    expect(wrapper.get('[data-testid="form-words"] [role="alert"]').text()).toBe(
      ru.errors.amountsHidden,
    );
    wrapper.unmount();
  });

  it('is the same page whatever the amount is', async () => {
    stillClock();
    amountsSwitch(true);
    const small = await open(SMALL);
    const first = page(small);
    small.unmount();
    const large = await open(LARGE);
    expect(page(large)).toBe(first);
    large.unmount();
  });
});
