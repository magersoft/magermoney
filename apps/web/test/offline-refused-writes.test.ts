import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineComponent } from 'vue';
import { mount } from '@vue/test-utils';
import {
  QueryClient,
  VueQueryPlugin,
  dehydrate,
  hydrate,
  onlineManager,
  type DehydratedState,
} from '@tanstack/vue-query';
import { defaultQueryOptions } from '../src/app/query.js';
import { registerOfflineWrites } from '../src/app/offline-writes.js';
import { NotSentError } from '../src/shared/api/client.js';
import { errorKeyFor } from '../src/shared/api/error-messages.js';
import { API_KEY, OWNER_KEY } from '../src/shared/api/use-api.js';
import {
  useArchiveAccount,
  useCreateAccount,
  useDeleteAccount,
} from '../src/modules/accounts/application/use-account-mutations.js';
import {
  useAddValuation,
  useArchiveAsset,
  useCreateAsset,
  useDeleteValuation,
  useUpdateAsset,
} from '../src/modules/assets/application/use-asset-mutations.js';
import {
  useCreateBudget,
  useDeleteBudget,
  useUpdateBudget,
} from '../src/modules/budgets/application/use-budget-mutations.js';
import { useConnectedCurrencies } from '../src/modules/currencies/application/use-currencies.js';
import {
  useCreateExpense,
  useDeleteExpense,
  useUpdateExpense,
} from '../src/modules/expenses/application/use-expense-mutations.js';
import {
  useArchiveGoal,
  useCreateGoal,
  useUpdateGoal,
} from '../src/modules/goals/application/use-goal-mutations.js';
import {
  useCreateIncomeSource,
  useDeleteIncomeSource,
  useUpdateIncomeSource,
} from '../src/modules/income/application/use-income-source-mutations.js';
import { useManualRate } from '../src/modules/rates/application/use-manual-rate.js';
import { useRefreshRates } from '../src/modules/rates/application/use-refresh-rates.js';

/**
 * Every write a screen makes that has no place in the offline queue (TASK-076).
 * Before, each paused with no connection, went to IndexedDB, and after a
 * restart was refused for having no code and dropped without a word. Now the
 * write fails while the form is still open: the form says nothing was saved
 * (`offline.notSaved`), and a restart finds nothing that could be lost.
 *
 * The request never leaves the device, so the inputs only have to reach `fetch`.
 */

const OWNER = '99999999-9999-4999-8999-999999999999';
const ID = '11111111-1111-4111-8111-111111111111';
const ASSET = '22222222-2222-4222-8222-222222222222';

type Send = () => Promise<unknown>;
interface Row {
  screen: string;
  write: string;
  /** Called in `setup`, as the screen calls its composables; hands back the write. */
  use: () => Send;
}

const rows: Row[] = [
  {
    screen: 'AccountFormPage',
    write: 'new account',
    use: () => {
      const { create } = useCreateAccount();
      return () => create({ name: 'Cash', currency: 'EUR' } as never);
    },
  },
  {
    screen: 'AccountDetailPage',
    write: 'archive an account',
    use: () => {
      const { setArchived } = useArchiveAccount();
      return () => setArchived({ id: ID, archivedAt: null } as never, true);
    },
  },
  {
    screen: 'AccountDetailPage',
    write: 'delete an account',
    use: () => {
      const { remove } = useDeleteAccount();
      return () => remove({ id: ID } as never);
    },
  },
  {
    screen: 'GoalFormPage',
    write: 'new goal',
    use: () => {
      const { create } = useCreateGoal();
      return () => create({ name: 'Car', targetAmount: '10000', currency: 'EUR' } as never);
    },
  },
  {
    screen: 'GoalFormPage',
    write: 'edit a goal',
    use: () => {
      const { update } = useUpdateGoal();
      return () => update(ID, { name: 'House' }, {});
    },
  },
  {
    screen: 'GoalPage',
    write: 'delete a goal',
    use: () => {
      const { archive } = useArchiveGoal();
      return () => archive({ id: ID } as never, []);
    },
  },
  {
    screen: 'ExpenseSheet',
    write: 'new expense',
    use: () => {
      const { create } = useCreateExpense();
      return () => create({ name: 'Rent', amount: '1400', currency: 'EUR' } as never);
    },
  },
  {
    screen: 'ExpenseSheet',
    write: 'edit or end an expense',
    use: () => {
      const { update } = useUpdateExpense();
      return () => update(ID, { activeTo: '2026-12-03' }, {});
    },
  },
  {
    screen: 'ExpenseSheet',
    write: 'delete an expense',
    use: () => {
      const { remove } = useDeleteExpense();
      return () => remove({ id: ID } as never);
    },
  },
  {
    screen: 'BudgetFormPage',
    write: 'new budget',
    use: () => {
      const { create } = useCreateBudget();
      return () => create({ name: 'Groceries', limit: '400', currency: 'EUR' } as never);
    },
  },
  {
    screen: 'BudgetFormPage',
    write: 'edit a budget',
    use: () => {
      const { update } = useUpdateBudget();
      return () => update(ID, { name: 'Food' }, {});
    },
  },
  {
    screen: 'BudgetFormPage',
    write: 'delete a budget',
    use: () => {
      const { remove } = useDeleteBudget();
      return () => remove({ id: ID } as never);
    },
  },
  {
    screen: 'IncomeSourceFormPage, InflowSheet',
    write: 'new income source',
    use: () => {
      const { create } = useCreateIncomeSource();
      return () => create({ name: 'Other', grossAmount: '0', currency: 'EUR' } as never);
    },
  },
  {
    screen: 'IncomeSourceFormPage, IncomeSourcePage',
    write: 'edit or end an income source',
    use: () => {
      const { update } = useUpdateIncomeSource();
      return () => update(ID, { activeTo: '2026-12-03' }, {});
    },
  },
  {
    screen: 'IncomeSourcePage',
    write: 'delete an income source',
    use: () => {
      const { remove } = useDeleteIncomeSource();
      return () => remove({ id: ID } as never);
    },
  },
  {
    screen: 'AssetFormPage',
    write: 'new asset',
    use: () => {
      const { create } = useCreateAsset();
      return () => create({ name: 'Car', currency: 'EUR' } as never);
    },
  },
  {
    screen: 'AssetFormPage',
    write: 'edit an asset',
    use: () => {
      const { update } = useUpdateAsset();
      return () => update(ID, { name: 'Bike' }, {});
    },
  },
  {
    screen: 'AssetPage',
    write: 'delete an asset',
    use: () => {
      const { archive } = useArchiveAsset();
      return () => archive({ id: ID } as never);
    },
  },
  {
    screen: 'AssetPage',
    write: 'delete a valuation',
    use: () => {
      const { remove } = useDeleteValuation(ASSET);
      return () => remove({ id: ID } as never);
    },
  },
  {
    screen: 'ValuationSheet',
    write: 'new valuation',
    use: () => {
      const { add } = useAddValuation(ASSET);
      return () => add({ value: '9000', valuedOn: '2026-12-03' } as never);
    },
  },
  {
    screen: 'ManualRateSheet',
    write: 'set a rate by hand',
    use: () => {
      const { set } = useManualRate();
      return () => set({ base: 'USD', date: '2026-12-03', value: '0.92' }, null);
    },
  },
  {
    screen: 'RatesPage',
    write: 'remove a rate set by hand',
    use: () => {
      const { remove } = useManualRate();
      return () => remove({ base: 'USD', date: '2026-12-03' } as never);
    },
  },
  {
    screen: 'RatesPage, and pull-to-refresh on Home, Accounts and an account',
    write: 'refresh the rates',
    use: () => {
      const { refresh } = useRefreshRates();
      return () => refresh();
    },
  },
  {
    screen: 'CurrenciesPage',
    write: 'connect a currency',
    use: () => {
      const { connect } = useConnectedCurrencies();
      return () => connect('JPY');
    },
  },
  {
    screen: 'CurrenciesPage',
    write: 'disconnect a currency',
    use: () => {
      const { disconnect } = useConnectedCurrencies();
      return () => disconnect('JPY');
    },
  },
];

const offlineFetch = vi.fn(async (): Promise<Response> => {
  throw new NotSentError();
});

const clients: QueryClient[] = [];
/** Mounted, as `VueQueryPlugin` mounts it. */
const newClient = () => {
  const client = new QueryClient({ defaultOptions: defaultQueryOptions });
  client.mount();
  clients.push(client);
  return client;
};

/** The screen, reduced to its write: the composable called in `setup`, with the app's client and owner. */
function mountWrite(row: Row, client: QueryClient): Send {
  let send: Send | undefined;
  mount(
    defineComponent({
      setup() {
        send = row.use();
        return () => null;
      },
    }),
    {
      global: {
        plugins: [[VueQueryPlugin, { queryClient: client }]],
        provide: {
          [API_KEY as unknown as string]: { fetch: offlineFetch },
          [OWNER_KEY as unknown as string]: () => OWNER,
        },
      },
    },
  );
  if (!send) throw new Error(`${row.screen} never set up its write`);
  return send;
}

/** How a promise stands after `ms`. */
async function within(promise: Promise<unknown>, ms: number) {
  let error: unknown;
  const outcome = await Promise.race([
    promise.then(
      () => 'resolved' as const,
      (e: unknown) => {
        error = e;
        return 'rejected' as const;
      },
    ),
    new Promise<'pending'>((resolve) => setTimeout(() => resolve('pending'), ms)),
  ]);
  return { outcome, error };
}

afterEach(() => {
  onlineManager.setOnline(true);
  offlineFetch.mockClear();
  for (const client of clients.splice(0)) client.unmount();
});

describe('a write with no offline queue, made with no connection', () => {
  it.each(rows)(
    '$screen — $write: the form hears it was not saved, and a restart has nothing to lose',
    async (row) => {
      // --- The tab with no connection: the write fails while its form is open ---
      const offline = newClient();
      const send = mountWrite(row, offline);
      onlineManager.setOnline(false);

      const { outcome, error } = await within(send(), 1500);

      expect(outcome).toBe('rejected');
      expect(errorKeyFor(error, 'screen.fallback')).toBe('offline.notSaved');
      expect(
        offline
          .getMutationCache()
          .getAll()
          .some((m) => m.state.isPaused),
      ).toBe(false);

      // --- The restart: what the persister stored, restored into the next tab ---
      const stored = JSON.parse(JSON.stringify(dehydrate(offline))) as DehydratedState;
      expect(stored.mutations).toEqual([]);

      onlineManager.setOnline(true);
      const fetch = vi.fn(async () => new Response('{}', { status: 200 }));
      const restored = newClient();
      registerOfflineWrites(restored, { fetch }, () => OWNER);
      hydrate(restored, stored);
      await restored.resumePausedMutations();

      expect(fetch).not.toHaveBeenCalled();
    },
    5000,
  );
});
