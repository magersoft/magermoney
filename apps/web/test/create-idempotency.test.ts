import { describe, expect, it } from 'vitest';
import { defineComponent, h } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import type { ApiClient } from '../src/shared/api/client.js';
import { API_KEY } from '../src/shared/api/use-api.js';
import { accountsApi } from '../src/modules/accounts/infrastructure/accounts-api.js';
import { assetsApi } from '../src/modules/assets/infrastructure/assets-api.js';
import { budgetsApi } from '../src/modules/budgets/infrastructure/budgets-api.js';
import { expensesApi } from '../src/modules/expenses/infrastructure/expenses-api.js';
import { goalsApi } from '../src/modules/goals/infrastructure/goals-api.js';
import { incomeSourcesApi } from '../src/modules/income/infrastructure/income-sources-api.js';
import { inflowsApi } from '../src/modules/income/infrastructure/inflows-api.js';
import { transfersApi } from '../src/modules/transfers/infrastructure/transfers-api.js';
import { useCreateAccount } from '../src/modules/accounts/application/use-account-mutations.js';
import { useRecordBalance } from '../src/modules/accounts/application/use-record-balance.js';
import {
  useAddValuation,
  useCreateAsset,
} from '../src/modules/assets/application/use-asset-mutations.js';
import { useCreateBudget } from '../src/modules/budgets/application/use-budget-mutations.js';
import { useExpenseCategories } from '../src/modules/expenses/application/use-expense-categories.js';
import { useCreateExpense } from '../src/modules/expenses/application/use-expense-mutations.js';
import { useCreateGoal } from '../src/modules/goals/application/use-goal-mutations.js';
import { useCreateIncomeSource } from '../src/modules/income/application/use-income-source-mutations.js';
import { useCreateInflow } from '../src/modules/income/application/use-inflow-mutations.js';
import { useCreateTransfer } from '../src/modules/transfers/application/use-transfer-mutations.js';

const KEY = '0f8d3c1e-5b7a-4c2d-9e6f-1a2b3c4d5e6f';
const ID = '11111111-1111-4111-8111-111111111111';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** A client that records every POST and refuses it: only the request matters here. */
function recording() {
  const posts: { path: string; key: string | null }[] = [];
  const client: ApiClient = {
    fetch: async (path, init) => {
      if (init?.method === 'POST')
        posts.push({ path, key: new Headers(init.headers).get('idempotency-key') });
      return new Response(JSON.stringify({ code: 'refused', message: 'no' }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      });
    },
  };
  return { client, posts };
}

/** Every create the API offers, called the way the application layer calls it. */
const apis: [string, (c: ApiClient) => Promise<unknown>][] = [
  ['an account', (c) => accountsApi(c).create({} as never, KEY)],
  ['a balance', (c) => accountsApi(c).recordBalance(ID, { amount: '1' }, KEY)],
  ['a transfer', (c) => transfersApi(c).create({} as never, KEY)],
  ['an inflow', (c) => inflowsApi(c).create({} as never, KEY)],
  ['an income source', (c) => incomeSourcesApi(c).create({} as never, KEY)],
  ['an expense', (c) => expensesApi(c).create({} as never, KEY)],
  ['a budget', (c) => budgetsApi(c).create({} as never, KEY)],
  ['a goal', (c) => goalsApi(c).create({} as never, KEY)],
  ['an asset', (c) => assetsApi(c).create({} as never, KEY)],
  ['a valuation', (c) => assetsApi(c).addValuation(ID, {} as never, KEY)],
];

describe('the API client', () => {
  it.each(apis)('sends the key with %s', async (_name, call) => {
    const { client, posts } = recording();
    await call(client).catch(() => undefined);
    expect(posts).toEqual([{ path: expect.any(String), key: KEY }]);
  });
});

/** Every screen-facing create, as a form uses it: one call is one save. */
const savers: [string, () => (input: never) => Promise<unknown>][] = [
  ['an account', () => useCreateAccount().create],
  [
    'a balance',
    () => {
      const { record } = useRecordBalance();
      return (input) => record(ID, input);
    },
  ],
  ['a transfer', () => useCreateTransfer().create],
  ['an inflow', () => useCreateInflow().create],
  ['an income source', () => useCreateIncomeSource().create],
  ['an expense', () => useCreateExpense().create],
  ['a budget', () => useCreateBudget().create],
  ['a goal', () => useCreateGoal().create],
  ['an asset', () => useCreateAsset().create],
  ['a valuation', () => useAddValuation(ID).add],
];

function mountSaver(use: () => (input: never) => Promise<unknown>, client: ApiClient) {
  let save!: (input: never) => Promise<unknown>;
  mount(
    defineComponent({
      setup() {
        save = use();
        return () => h('div');
      },
    }),
    {
      global: {
        plugins: [
          [
            VueQueryPlugin,
            {
              queryClient: new QueryClient({
                defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
              }),
            },
          ],
        ],
        provide: { [API_KEY as unknown as string]: client },
      },
    },
  );
  return save;
}

describe('a save from a screen', () => {
  it.each(savers)(
    'sends %s under a key of its own, and the next save under another',
    async (_name, use) => {
      const { client, posts } = recording();
      const save = mountSaver(use, client);
      const input = {
        amount: '1',
        incomeSourceId: ID,
        fromAccountId: ID,
        toAccountId: ID,
        amountSent: '1',
      } as never;

      await save(input).catch(() => undefined);
      await save(input).catch(() => undefined);
      await flushPromises();

      expect(posts).toHaveLength(2);
      expect(posts[0]!.key).toMatch(UUID);
      expect(posts[1]!.key).toMatch(UUID);
      expect(posts[1]!.key).not.toBe(posts[0]!.key);
    },
  );
});

describe('a second tap on «Save» after the first was lost on the network', () => {
  it.each(savers)(
    'sends %s again under the same key',
    async (_name, use) => {
      const keys: (string | null)[] = [];
      const client: ApiClient = {
        fetch: async (_path, init) => {
          if (init?.method !== 'POST') return new Response('[]', { status: 200 });
          keys.push(new Headers(init.headers).get('idempotency-key'));
          // The first save may have landed; only its answer never came back.
          if (keys.length === 1) throw new TypeError('Failed to fetch');
          return new Response('{}', {
            status: 201,
            headers: { 'content-type': 'application/json' },
          });
        },
      };
      const save = mountSaver(use, client);
      const input = {
        amount: '1',
        incomeSourceId: ID,
        fromAccountId: ID,
        toAccountId: ID,
        amountSent: '1',
      } as never;

      await save(input).catch(() => undefined);
      await save(input).catch(() => undefined);
      await flushPromises();

      // The lost request goes out again under its own key: on the second tap, or, for
      // a write registered for the offline queue (it retries a lost answer itself,
      // `PARKED_OFFLINE`), before the first save has even returned.
      expect(keys[0]).toMatch(UUID);
      expect(keys[1]).toBe(keys[0]);
    },
    5000,
  );
});

describe('an expense whose category was typed in', () => {
  const expense = {
    id: ID,
    categoryId: ID,
    name: 'Интернет',
    amount: '200',
    currency: 'USD',
    period: 'monthly',
    billingDay: null,
    billingMonth: null,
    isEssential: false,
    activeFrom: '2026-01-01',
    activeTo: null,
  };
  /** The write is answered, the lists are not. */
  const answering: ApiClient = {
    fetch: (_path, init) =>
      init?.method === 'POST'
        ? Promise.resolve(new Response(JSON.stringify(expense), { status: 201 }))
        : new Promise(() => undefined),
  };
  const saved = async (input: object) => {
    let done = false;
    const save = mountSaver(() => {
      /* On screen, so that a second reading is asked for. */
      useExpenseCategories();
      return useCreateExpense().create;
    }, answering);
    void save(input as never).then(() => (done = true));
    await flushPromises();
    return done;
  };

  it('waits for the list of them, and any other one leaves on the answer', async () => {
    expect(await saved({ amount: '1', categoryId: ID })).toBe(true);
    expect(await saved({ amount: '1', categoryName: 'Кофе' })).toBe(false);
  });
});
