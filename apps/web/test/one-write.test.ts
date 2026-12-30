import { afterEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { h, type Component } from 'vue';
import { LiveAnnouncer } from '@magermoney/ui';
import AccountDetailPage from '../src/modules/accounts/ui/AccountDetailPage.vue';
import AssetPage from '../src/modules/assets/ui/AssetPage.vue';
import BudgetFormPage from '../src/modules/budgets/ui/BudgetFormPage.vue';
import CurrencySettings from '../src/modules/currencies/ui/CurrencySettings.vue';
import ExpenseFormPage from '../src/modules/expenses/ui/ExpenseFormPage.vue';
import SpendFormPage from '../src/modules/plan/ui/SpendFormPage.vue';
import GoalPage from '../src/modules/goals/ui/GoalPage.vue';
import GoalsSegment from '../src/modules/goals/ui/GoalsSegment.vue';
import IncomeSourcePage from '../src/modules/income/ui/IncomeSourcePage.vue';
import SettingsPage from '../src/modules/profile/ui/SettingsPage.vue';
import RatesPage from '../src/modules/rates/ui/RatesPage.vue';
import { waitedSome } from '../src/shared/api/use-write-wait.js';
import { SLOW_AFTER } from '../src/shared/api/write-time.js';
import { sourceDto } from './fixtures/income.js';
import { acc, apiOf, json, mountAt } from './fixtures/income-mount.js';

vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  const toast = Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), dismiss: vi.fn() });
  return { ...actual, useToast: () => ({ toast }) };
});

/*
 * One rule for every screen of one record that has more than one thing to press
 * (TASK-204): one of them writes at a time. The one that was pressed waits and says so,
 * the others are seen to be off, and a wait that goes on is told of, whichever it is.
 */
const ID = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const VALUATION = '33333333-3333-4333-8333-333333333333';

const budget = {
  id: ID,
  name: 'Groceries',
  icon: null,
  monthlyLimit: '1000',
  currency: 'EUR',
  activeFrom: '2026-01-01',
  activeTo: null,
  version: '1',
};
const expense = {
  id: ID,
  categoryId: OTHER,
  name: 'Rent',
  amount: '1400',
  currency: 'EUR',
  period: 'monthly',
  billingDay: null,
  billingMonth: null,
  isEssential: false,
  activeFrom: '2026-01-01',
  activeTo: null,
  version: '1',
};
const goal = {
  id: ID,
  name: 'Car',
  icon: null,
  color: null,
  targetAmount: '10000',
  currency: 'USD',
  targetDate: null,
  achievedAt: null,
  archivedAt: null,
  sortOrder: 0,
  version: '1',
};
const asset = {
  id: ID,
  name: 'BMW',
  icon: null,
  color: null,
  currency: 'USD',
  countsInTotal: true,
  acquiredOn: null,
  purchasePrice: null,
  archivedAt: null,
  value: '30000',
  valuedOn: '2026-09-01',
  version: '1',
};
const valuation = (id: string, valuedOn: string) => ({
  id,
  assetId: ID,
  value: '30000',
  valuedOn,
  note: null,
  createdAt: `${valuedOn}T10:00:00.000Z`,
  version: '1',
});

const BUDGET = {
  screen: BudgetFormPage,
  at: `/plan/budgets/${ID}/edit`,
  reads: { '/budgets': [budget] },
};
const EXPENSE = {
  screen: ExpenseFormPage,
  at: `/plan/expenses/${ID}/edit`,
  reads: { '/expenses': [expense] },
};
const spend = {
  id: ID,
  accountId: OTHER,
  way: 'debit',
  amount: '18',
  currency: 'EUR',
  accountAmount: '18',
  budgetId: null,
  budgetAmount: null,
  spentOn: '2026-09-01',
  note: null,
  createdAt: '2026-09-01T10:00:00.000Z',
  knownAt: '2026-09-01T10:00:00.000Z',
  updatedAt: '2026-09-01T10:00:00.000Z',
  version: '1',
};
const SPEND = {
  screen: SpendFormPage,
  at: `/plan/spends/${ID}/edit`,
  reads: {
    '/spends?limit=200': { items: [spend], next: null },
    '/accounts': [acc(OTHER, 'EUR', { version: '1' })],
  },
};
const SOURCE = {
  screen: IncomeSourcePage,
  at: `/plan/income/${ID}`,
  reads: { '/income-sources': [{ ...sourceDto, version: '1', paidThrough: '2026-01-10' }] },
};
const GOAL = {
  screen: GoalPage,
  at: `/goals/${ID}`,
  reads: {
    '/goals': [goal],
    '/accounts': [
      acc(OTHER, 'USD', { goalId: ID, version: '1' }),
      acc(VALUATION, 'EUR', { goalId: ID, version: '1' }),
    ],
  },
};
const ASSET = {
  screen: AssetPage,
  at: `/assets/${ID}`,
  reads: {
    '/assets': [asset],
    [`/assets/${ID}/valuations`]: [
      valuation(VALUATION, '2026-09-01'),
      valuation(OTHER, '2026-08-01'),
    ],
  },
};
const ACCOUNT = {
  screen: { render: () => h(AccountDetailPage, { accountId: ID, leads: true }) },
  at: `/accounts/${ID}`,
  reads: { '/accounts': [acc(ID, 'USD', { version: '1' })] },
};

const FORM = (kind: string) => ['form-submit', `${kind}-end`, `${kind}-delete`];
const ON_SOURCE = [
  'source-record-inflow',
  'source-edit',
  'source-end',
  'source-delete',
  'payday-mark',
  'payday-undo',
];
const ON_GOAL = [
  'goal-edit',
  `goal-release-${OTHER}`,
  `goal-release-${VALUATION}`,
  'goal-link-open',
  'goal-delete',
];
const ON_ASSET = [
  'asset-revalue',
  'asset-edit-link',
  `valuation-remove-${VALUATION}`,
  `valuation-remove-${OTHER}`,
  'asset-delete',
];
const ON_ACCOUNT = [
  'account-edit',
  'account-pin',
  'account-menu',
  'account-record',
  'account-transfer',
];

interface Case {
  what: string;
  on: { screen: Component; at: string; reads: Record<string, unknown> };
  /** What can be pressed on the screen, by its test id. */
  all: string[];
  pressed: string;
  /** What it says meanwhile. Nothing where the screen shows the outcome at the press, and the button goes with it. */
  says?: string;
  /** Where the press is not a click on it. */
  press?: () => Promise<void>;
}

const page = () => new DOMWrapper(document.body);
const at = (id: string) => page().get(`[data-testid="${id}"]`);
const settle = async () => {
  for (let i = 0; i < 6; i++) await flushPromises();
  await vi.dynamicImportSettled();
  await flushPromises();
};
const asks =
  (button: string, question = button) =>
  async () => {
    await at(button).trigger('click');
    await settle();
    await at(`${question}-confirm`).trigger('click');
  };
const inMenu = (word: string) => async () => {
  await at('account-menu').trigger('keydown', { key: 'Enter' });
  await settle();
  [...document.querySelectorAll<HTMLElement>('[data-slot="dropdown-menu-item"]')]
    .find((item) => item.textContent?.trim() === word)!
    .click();
  await settle();
};
const save =
  (field: string, value = 'Other') =>
  async () => {
    await at(field).get('input').setValue(value);
    await page().get('form').trigger('submit');
  };

const CASES: Case[] = [
  {
    what: 'saving a budget',
    on: BUDGET,
    all: FORM('budget'),
    pressed: 'form-submit',
    says: 'Сохраняем…',
    press: save('budget-name'),
  },
  {
    what: 'ending a budget',
    on: BUDGET,
    all: FORM('budget'),
    pressed: 'budget-end',
    says: 'Завершаем…',
  },
  {
    what: 'deleting a budget',
    on: BUDGET,
    all: FORM('budget'),
    pressed: 'budget-delete',
    says: 'Удаляем…',
    press: asks('budget-delete'),
  },
  {
    what: 'saving an expense',
    on: EXPENSE,
    all: FORM('expense'),
    pressed: 'form-submit',
    says: 'Сохраняем…',
    press: save('expense-name'),
  },
  {
    what: 'ending an expense',
    on: EXPENSE,
    all: FORM('expense'),
    pressed: 'expense-end',
    says: 'Завершаем…',
  },
  {
    what: 'deleting an expense',
    on: EXPENSE,
    all: FORM('expense'),
    pressed: 'expense-delete',
    says: 'Удаляем…',
    press: asks('expense-delete'),
  },
  {
    what: 'saving a spend',
    on: SPEND,
    all: ['form-submit', 'spend-delete'],
    pressed: 'form-submit',
    says: 'Сохраняем…',
    press: save('spend-amount', '20'),
  },
  {
    what: 'deleting a spend',
    on: SPEND,
    all: ['form-submit', 'spend-delete'],
    pressed: 'spend-delete',
    says: 'Удаляем…',
    press: asks('spend-delete'),
  },
  {
    what: 'ending a source',
    on: SOURCE,
    all: ON_SOURCE,
    pressed: 'source-end',
    says: 'Завершаем…',
  },
  {
    what: 'deleting a source',
    on: SOURCE,
    all: ON_SOURCE,
    pressed: 'source-delete',
    says: 'Удаляем…',
    press: asks('source-delete'),
  },
  {
    what: 'marking a payday',
    on: SOURCE,
    all: ON_SOURCE,
    pressed: 'payday-mark',
    says: 'Отмечаем…',
    press: async () => {
      await at('payday-mark').trigger('click');
      await settle();
      /* Nothing has come from the source, so it asks first; the day after next is of no matter. */
      while (page().find('[data-testid="payday-absent"]').exists()) {
        await at('payday-absent').trigger('click');
        await settle();
      }
      if (page().find('[data-testid="payday-included"]').exists())
        await at('payday-included').trigger('click');
    },
  },
  {
    what: 'taking a payday back',
    on: SOURCE,
    all: ON_SOURCE,
    pressed: 'payday-undo',
  },
  {
    what: 'taking an account off a goal',
    on: GOAL,
    all: ON_GOAL,
    pressed: `goal-release-${OTHER}`,
  },
  {
    what: 'deleting a goal',
    on: GOAL,
    all: ON_GOAL,
    pressed: 'goal-delete',
    says: 'Удаляем…',
    press: asks('goal-delete'),
  },
  {
    what: 'taking a valuation off an asset',
    on: ASSET,
    all: ON_ASSET,
    pressed: `valuation-remove-${OTHER}`,
    says: 'Удаляем…',
    press: asks(`valuation-remove-${OTHER}`, 'valuation-remove'),
  },
  {
    what: 'deleting an asset',
    on: ASSET,
    all: ON_ASSET,
    pressed: 'asset-delete',
    says: 'Удаляем…',
    press: asks('asset-delete'),
  },
  {
    what: 'pinning an account',
    on: ACCOUNT,
    all: ON_ACCOUNT,
    pressed: 'account-pin',
    says: 'Сохраняем…',
  },
  {
    what: 'archiving an account',
    on: ACCOUNT,
    all: ON_ACCOUNT,
    pressed: 'account-menu',
    says: 'Сохраняем…',
    press: inMenu('В архив'),
  },
  {
    what: 'deleting an account',
    on: ACCOUNT,
    all: ON_ACCOUNT,
    pressed: 'account-menu',
    says: 'Удаляем…',
    press: async () => {
      await inMenu('Удалить')();
      await at('account-delete-confirm').trigger('click');
    },
  },
];

const mounted: VueWrapper[] = [];
afterEach(() => {
  vi.useRealTimers();
  mounted.splice(0).forEach((one) => one.unmount());
  document.body.innerHTML = '';
});

async function open({ screen, at: where, reads }: Case['on']) {
  const writes: string[] = [];
  let refuse!: () => void;
  const fetch = apiOf((path, init) => {
    const method = init?.method ?? 'GET';
    if (method === 'GET') return path in reads ? json(reads[path]) : undefined;
    if (path === '/rates/refresh') return undefined;
    writes.push(`${method} ${path}`);
    return new Promise<Response>((resolve) => {
      refuse = () => resolve(json({ error: { code: 'internal', message: 'boom' } }, 500));
    });
  });
  mounted.push(mount(LiveAnnouncer, { attachTo: document.body }));
  mounted.push((await mountAt(screen, where, fetch, {}, true)).wrapper);
  await settle();
  return { writes, refuse: () => refuse() };
}

const isOff = (id: string) => {
  const { disabled, 'aria-disabled': off } = at(id).attributes();
  return disabled !== undefined || off === 'true';
};
const spoken = () => page().get('[data-slot="announcer"]').text();
const waiting = () =>
  page()
    .findAll('[data-slot="button"][aria-busy="true"], header [aria-busy="true"]')
    .map((button) => button.attributes('data-testid'));

describe('one write at a time on the screen of one record', () => {
  it.each(CASES)('$what', async ({ on, all, pressed, says, press }) => {
    const { writes, refuse } = await open(on);
    expect(all.filter(isOff)).toEqual([]);
    const heard: string[] = [];
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'],
    });
    await (press ?? (() => at(pressed).trigger('click')))();
    await settle();
    expect(writes).toHaveLength(1);

    /* The one that was pressed waits, and nothing beside it says that it does. */
    const there = says ? all : all.filter((id) => id !== pressed);
    expect(waiting()).toEqual(says ? [pressed] : []);
    expect(there.filter((id) => id !== pressed && !isOff(id))).toEqual([]);
    for (const past of [300, 300]) {
      await vi.advanceTimersByTimeAsync(past);
      if (spoken() && heard.at(-1) !== spoken()) heard.push(spoken());
    }
    expect(heard).toEqual(says ? [says] : []);

    /* Pressed all the same, it is not sent. */
    for (const id of there) await at(id).trigger('click');
    await settle();
    expect(writes).toHaveLength(1);

    /* A wait that goes on is told of. */
    expect(waitedSome.value).toBe(false);
    await vi.advanceTimersByTimeAsync(SLOW_AFTER + 1_000);
    expect(waitedSome.value).toBe(true);

    refuse();
    await settle();
    await vi.advanceTimersByTimeAsync(1_000);
    await settle();
    expect(waitedSome.value).toBe(false);
    expect(waiting()).toEqual([]);
    expect(all.filter(isOff)).toEqual([]);
  });
});

/* Not a record's own screen, but a press there is waited for just the same. */
describe('a long wait is told of', () => {
  const rate = (base: string) => ({
    base,
    quote: 'USD',
    value: '1.2',
    date: '2026-09-17',
    source: 'manual',
    version: '1',
  });
  it.each([
    {
      what: 'a goal put first',
      on: {
        screen: GoalsSegment,
        at: '/goals',
        reads: { '/goals': [goal, { ...goal, id: OTHER, name: 'House', sortOrder: 1 }] },
      },
      press: () => page().get('[data-testid="goal-priority"] button').trigger('click'),
    },
    {
      what: 'an own rate taken back',
      on: {
        screen: RatesPage,
        at: '/settings/rates',
        reads: { '/rates': [rate('EUR'), rate('RUB')] },
      },
      press: () => at('rate-remove-RUB').trigger('click'),
    },
    {
      what: 'a currency connected',
      on: { screen: CurrencySettings, at: '/settings/currencies', reads: {} },
      press: () =>
        mounted
          .at(-1)!
          .findComponent({ name: 'CurrencySelect' })
          .vm.$emit('update:modelValue', 'GBP'),
    },
    {
      what: 'a name written in the settings',
      on: { screen: SettingsPage, at: '/settings', reads: {} },
      press: async () => {
        await page().get('#display-name').setValue('Sam');
        await page().get('#display-name').trigger('blur');
      },
    },
  ])('$what', async ({ on, press }) => {
    const { writes, refuse } = await open(on);
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
    await press();
    await settle();
    expect(writes).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(SLOW_AFTER + 1_000);
    expect(waitedSome.value).toBe(true);
    refuse();
    await settle();
    expect(waitedSome.value).toBe(false);
  });
});
