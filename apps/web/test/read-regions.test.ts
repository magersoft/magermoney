import AccountFormPage from '../src/modules/accounts/ui/AccountFormPage.vue';
import AssetFormPage from '../src/modules/assets/ui/AssetFormPage.vue';
import BudgetFormPage from '../src/modules/budgets/ui/BudgetFormPage.vue';
import ExpenseFormPage from '../src/modules/expenses/ui/ExpenseFormPage.vue';
import GoalFormPage from '../src/modules/goals/ui/GoalFormPage.vue';
import IncomeSourceFormPage from '../src/modules/income/ui/IncomeSourceFormPage.vue';
import { effectScope } from 'vue';
import { bindCacheToSession } from '../src/app/session-cache.js';
import { createPersister, persistOptions } from '../src/app/query.js';
import DashboardPage from '../src/modules/dashboard/ui/DashboardPage.vue';
import {
  persistQueryClientRestore,
  persistQueryClientSave,
} from '@tanstack/query-persist-client-core';
import { QueryClient } from '@tanstack/vue-query';
import { flushPromises } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import AccountsPage from '../src/modules/accounts/ui/AccountsPage.vue';
import AccountsScreen from '../src/modules/accounts/ui/AccountsScreen.vue';
import AssetPage from '../src/modules/assets/ui/AssetPage.vue';
import AssetsSegment from '../src/modules/assets/ui/AssetsSegment.vue';
import BudgetsSegment from '../src/modules/plan/ui/BudgetsSegment.vue';
import ExpensesSegment from '../src/modules/expenses/ui/ExpensesSegment.vue';
import GoalPage from '../src/modules/goals/ui/GoalPage.vue';
import GoalsSegment from '../src/modules/goals/ui/GoalsSegment.vue';
import IncomeSegment from '../src/modules/income/ui/IncomeSegment.vue';
import IncomeSourcePage from '../src/modules/income/ui/IncomeSourcePage.vue';
import TransfersPage from '../src/modules/transfers/ui/TransfersPage.vue';
import CloseMonthPage from '../src/modules/savings/ui/CloseMonthPage.vue';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import ru from '../src/locales/ru.json';
import { acc, apiOf, json, mountAt } from './fixtures/income-mount.js';
import { sourceDto } from './fixtures/income.js';

const id = '11111111-1111-4111-8111-111111111111';
const currency = 'EUR';
const name = 'Cached row';
const common = { id, name, currency, icon: null, color: null, archivedAt: null };
const asset = {
  ...common,
  countsInTotal: true,
  acquiredOn: null,
  purchasePrice: null,
  value: '12',
  valuedOn: '2026-09-01',
};
const goal = { ...common, targetAmount: '100', targetDate: null, achievedAt: null, sortOrder: 0 };
const budget = { ...common, monthlyLimit: '10', activeFrom: '2020-01-01', activeTo: null };
const expense = {
  ...budget,
  amount: '10',
  categoryId: id,
  period: 'monthly',
  billingDay: null,
  billingMonth: null,
  isEssential: false,
};
const transfer = {
  id,
  fromAccountId: id,
  toAccountId: id,
  amountSent: '10',
  amountReceived: '10',
  occurredAt: '2026-09-17T00:00:00.000Z',
  note: name,
  realisedRate: null,
  fee: null,
};

const data = apiOf((path) => {
  if (path === '/accounts') return json([acc(id, currency, { name })]);
  if (path === '/goals') return json([goal]);
  if (path === '/assets') return json([asset]);
  if (path === '/expenses') return json([expense]);
  if (path === '/budgets') return json([budget]);
  if (path.startsWith('/spends')) return json({ items: [], next: null });
  if (path === '/income-sources') return json([{ ...sourceDto, name }]);
  if (path.startsWith('/transfers?')) return json([transfer]);
  return undefined;
});
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const matrix = [
  ['accounts', AccountsPage, '/accounts', '/rates', ['rates', null]],
  ['transfers', TransfersPage, '/transfers', '/transfers', ['transfers', 'all']],
  ['income', IncomeSegment, '/plan?tab=income', '/income-sources', ['income-sources']],
  ['expenses', ExpensesSegment, '/plan?tab=expenses', '/expenses', ['expenses']],
  ['budgets', BudgetsSegment, '/plan?tab=budgets', '/budgets', ['budgets']],
  ['assets', AssetsSegment, '/goals?tab=assets', '/assets', ['assets']],
  ['asset detail', AssetPage, '/assets/' + id, '/assets', ['assets']],
  ['goals', GoalsSegment, '/goals', '/goals', ['goals']],
  ['goal detail', GoalPage, '/goals/' + id, '/goals', ['goals']],
] as const;
afterEach(resetDisplayCurrency);

for (const [label, screen, route, target, key] of matrix) {
  it(label + ' retains cached rows after a background HTTP 500', async () => {
    const qc = client();
    let fail = false;
    const { wrapper } = await mountAt(
      screen,
      route,
      (path) =>
        fail && path.split('?')[0] === target ? Promise.resolve(json({}, 500)) : data(path),
      {},
      true,
      qc,
    );
    try {
      await flushPromises();
      expect(wrapper.text()).toContain(name);
      expect(qc.getQueryData(key)).toBeDefined();
      fail = true;
      await qc.refetchQueries({ queryKey: key, exact: true });
      await flushPromises();
      expect(qc.getQueryState(key)?.status).toBe('error');
      expect(wrapper.text()).toContain(name);
      expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    } finally {
      wrapper.unmount();
    }
  });
}

// A fresh client reads the actual persisted JSON. No worker, even on the first read.
let stored: string | undefined;
vi.mock('idb-keyval', () => ({
  get: async () => stored,
  update: async (_key: string, change: (raw?: string) => string) => {
    stored = change(stored);
  },
}));
for (const [label, screen, route] of [
  ...matrix,
  ['home', DashboardPage, '/'],
  ['account detail', AccountsScreen, '/accounts/' + id],
  ['source detail', IncomeSourcePage, '/plan/income/' + sourceDto.id],
] as const) {
  it(label + ' reopens offline after a failed refresh with only the saved queries', async () => {
    const scope = effectScope();
    const qc = client();
    const restored = client();
    const claim = (cache: QueryClient) =>
      scope.run(() => bindCacheToSession(cache, () => id, Promise.resolve()));
    await claim(qc);
    let fail = false;
    const first = await mountAt(
      screen,
      route,
      (path) => (fail ? Promise.resolve(json({}, 500)) : data(path)),
      {},
      true,
      qc,
    );
    try {
      await flushPromises();
      expect(first.wrapper.text().includes(name)).toBe(true);
      fail = true;
      await qc.refetchQueries({ type: 'active' });
      expect(
        qc
          .getQueryCache()
          .findAll({ type: 'active', stale: true })
          .some((q) => q.state.status === 'error'),
      ).toBe(true);
      stored = undefined;
      const writer = createPersister();
      await persistQueryClientSave(persistOptions(qc, writer));
      await writer.flush();
      await persistQueryClientRestore(persistOptions(restored, createPersister()));
      expect(
        restored
          .getQueryCache()
          .getAll()
          .some((q) => q.state.error !== null),
      ).toBe(false);
      await claim(restored);
    } finally {
      first.wrapper.unmount();
      scope.stop();
    }
    const next = await mountAt(
      screen,
      route,
      async () => {
        throw new TypeError('offline');
      },
      {},
      true,
      restored,
    );
    try {
      await flushPromises();
      expect(next.wrapper.text().includes(name)).toBe(true);
      expect(next.wrapper.find('[role="alert"]').exists()).toBe(false);
    } finally {
      next.wrapper.unmount();
    }
  });
}

it('keeps focus and the retry status during a failed retry', async () => {
  let answer!: (response: Response) => void;
  let attempt = 0;
  const { wrapper } = await mountAt(TransfersPage, '/transfers', (path) =>
    path.startsWith('/transfers?')
      ? ++attempt === 1
        ? Promise.resolve(json({}, 500))
        : new Promise((resolve) => {
            answer = resolve;
          })
      : data(path),
  );
  try {
    await flushPromises();
    const button = wrapper.get('[role="alert"] button');
    (button.element as HTMLElement).focus();
    await button.trigger('click');
    await flushPromises();
    expect(attempt).toBe(2);
    expect(document.activeElement === button.element).toBe(true);
    expect(button.attributes('aria-busy')).toBe('true');
    answer(json({}, 500));
    await flushPromises();
    expect(document.activeElement === button.element).toBe(true);
    expect(button.text()).toBe(ru.readState.retry);
  } finally {
    wrapper.unmount();
  }
});

for (const [label, screen, route, target, network] of [
  ['source inflows', IncomeSourcePage, '/plan/income/' + sourceDto.id, '/inflows', false],
  ['asset valuations', AssetPage, '/assets/' + id, '/assets/' + id + '/valuations', false],
  ['account journal', AccountsScreen, '/accounts/' + id, '/accounts/' + id + '/balances', true],
  ['month close', CloseMonthPage, '/close?step=result', '/snapshots', true],
] as const) {
  it(label + ' reports the failed read in its own region', async () => {
    const { wrapper } = await mountAt(screen, route, async (path) => {
      if (path.split('?')[0] !== target) return data(path);
      if (network) throw new TypeError('Failed to fetch');
      return json({}, 500);
    });
    try {
      await flushPromises();
      if (label !== 'month close') expect(wrapper.text()).toContain(name);
      const alert = wrapper.find('[role="alert"]');
      expect(alert.exists()).toBe(true);
      if (network) expect(alert.text()).toContain(ru.readState.offline);
      expect(alert.find('button').exists()).toBe(true);
      if (label === 'source inflows')
        expect(wrapper.text()).not.toContain(ru.income.source.noInflows);
    } finally {
      wrapper.unmount();
    }
  });
}

for (const [screen, path] of [
  [ExpensesSegment, '/plan?tab=expenses'],
  [BudgetsSegment, '/plan?tab=budgets'],
] as const) {
  it(path + ' offers to retry a missing rates response', async () => {
    let calls = 0;
    const { wrapper } = await mountAt(screen, path, (endpoint) => {
      if (endpoint === '/rates' && ++calls === 1) return Promise.resolve(json({}, 500));
      return data(endpoint);
    });
    try {
      await flushPromises();
      await wrapper.get('[role="alert"] button').trigger('click');
      await flushPromises();
      /* What appears with the answer asks again: here nothing is fresh for long. */
      expect(calls).toBe(screen === BudgetsSegment ? 3 : 2);
      expect(wrapper.find('[role="alert"]').exists()).toBe(false);
      expect(wrapper.text()).toContain(name);
    } finally {
      wrapper.unmount();
    }
  });
}

for (const endpoint of ['/accounts', '/rates']) {
  it(
    'goal cards retry missing progress from ' + endpoint + ' and show a real zero after recovery',
    async () => {
      let calls = 0;
      let failing = true;
      const { wrapper } = await mountAt(GoalsSegment, '/goals', (path) => {
        if (path === endpoint) {
          calls++;
          if (failing) return Promise.resolve(json({}, 500));
        }
        /* A goal nothing funds has no bar at all, so this one is funded by an empty account. */
        if (path === '/accounts')
          return Promise.resolve(json([acc(id, currency, { name, goalId: id, balance: '0' })]));
        return data(path);
      });
      try {
        await flushPromises();
        expect(wrapper.text()).toContain(name);
        expect(wrapper.find('[role="progressbar"]').exists()).toBe(false);
        const before = calls;
        failing = false;
        await wrapper.get('[role="alert"] button').trigger('click');
        await flushPromises();
        expect(calls).toBeGreaterThan(before);
        expect(wrapper.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('0');
      } finally {
        wrapper.unmount();
      }
    },
  );
}

const editForms = [
  [
    AccountFormPage,
    '/accounts/' + id + '/edit',
    '/accounts',
    ['accounts'],
    ru.readState.accountNotFound,
  ],
  [GoalFormPage, '/goals/' + id + '/edit', '/goals', ['goals'], ru.goals.form.missing],
  [AssetFormPage, '/assets/' + id + '/edit', '/assets', ['assets'], ru.assets.form.missing],
  [
    IncomeSourceFormPage,
    '/plan/income/' + sourceDto.id + '/edit',
    '/income-sources',
    ['income-sources'],
    ru.income.source.notFound,
  ],
  [
    ExpenseFormPage,
    '/plan/expenses/' + id + '/edit',
    '/expenses',
    ['expenses'],
    ru.expenses.form.notFound,
  ],
  [
    BudgetFormPage,
    '/plan/budgets/' + id + '/edit',
    '/budgets',
    ['budgets'],
    ru.budgets.form.notFound,
  ],
] as const;

for (const [screen, path, endpoint, key, missing] of editForms) {
  it(path + ' shows a retry before it can say the record is missing', async () => {
    let calls = 0;
    const { wrapper } = await mountAt(screen, path, (url) =>
      url === endpoint ? Promise.resolve(++calls === 1 ? json({}, 500) : json([])) : data(url),
    );
    try {
      await flushPromises();
      expect(wrapper.text()).not.toContain(missing);
      await wrapper.get('[role="alert"] button').trigger('click');
      await flushPromises();
      expect(calls).toBe(2);
      expect(wrapper.text()).toContain(missing);
    } finally {
      wrapper.unmount();
    }
  });

  it(path + ' keeps the typed name after a background HTTP 500', async () => {
    const qc = client();
    let fail = false;
    const { wrapper } = await mountAt(
      screen,
      path,
      (url) => (url === endpoint && fail ? Promise.resolve(json({}, 500)) : data(url)),
      {},
      false,
      qc,
    );
    try {
      await flushPromises();
      const input = [...document.querySelectorAll('input')].find((item) => item.value === name);
      expect(input).toBeDefined();
      input!.value = 'Unsaved name';
      input!.dispatchEvent(new Event('input', { bubbles: true }));
      fail = true;
      await qc.refetchQueries({ queryKey: key, exact: true });
      await flushPromises();
      expect(qc.getQueryState(key)?.status).toBe('error');
      expect(input!.isConnected).toBe(true);
      expect(input!.value).toBe('Unsaved name');
      expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    } finally {
      wrapper.unmount();
    }
  });
}

/* The shell says it once for the whole app (`ConnectionMark`), so no screen repeats it. */
for (const [label, answer, repeats] of [
  ['a refusal', () => json({}, 500), true],
  ['a request that never arrived', () => Promise.reject(new TypeError('Failed to fetch')), false],
  ['a gateway with nobody behind it', () => json({}, 503), false],
] as const) {
  it(`${repeats ? 'says' : 'does not repeat'} on the screen that a refresh failed after ${label}`, async () => {
    let down = false;
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { wrapper } = await mountAt(
      AccountsPage,
      '/accounts',
      async (path) => (down ? answer() : data(path)),
      {},
      false,
      qc,
    );
    try {
      await flushPromises();
      down = true;
      await qc.refetchQueries({ type: 'active' });
      await flushPromises();
      expect(wrapper.text()).toContain(name);
      expect(wrapper.text().includes(ru.readState.refreshFailed)).toBe(repeats);
    } finally {
      wrapper.unmount();
    }
  });
}
