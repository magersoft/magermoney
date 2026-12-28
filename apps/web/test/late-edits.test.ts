import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  QueryClient,
  dehydrate,
  hydrate,
  onlineManager,
  type DehydratedState,
} from '@tanstack/vue-query';
import { defineComponent, h } from 'vue';
import { mount } from '@vue/test-utils';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { SessionMutationCache } from '@/shared/api/session-hold';
import { registerOfflineWrites } from '../src/app/offline-writes.js';
import { defaultQueryOptions } from '../src/app/query.js';
import { clearClientCaches } from '../src/shared/cache/client-caches.js';
import { RecordChangedError } from '../src/shared/api/edits.js';
import {
  keepPresent,
  retryUnsaved,
  unsavedWrites,
  watchUnsavedWrites,
} from '../src/shared/api/unsaved-writes.js';
import { API_KEY, OWNER_KEY } from '../src/shared/api/use-api.js';
import {
  useArchiveAccount,
  useUpdateAccount,
} from '../src/modules/accounts/application/use-account-mutations.js';
import { useUpdateExpense } from '../src/modules/expenses/application/use-expense-mutations.js';
import { useEditBalance } from '../src/modules/accounts/application/use-record-balance.js';
import { useUpdateInflow } from '../src/modules/income/application/use-inflow-mutations.js';
import { useUpdateTransfer } from '../src/modules/transfers/application/use-transfer-mutations.js';
import { useUpdateGoal } from '../src/modules/goals/application/use-goal-mutations.js';
import './fixtures/change-question.js';
import { acc, apiOf } from './fixtures/income-mount.js';
import { versionedServer } from './fixtures/versioned-server.js';

/**
 * An edit made earlier that reaches the server later (TASK-172). Each of the three
 * was seen in the app: a balance of 200 and then 300 left 200 in the database.
 */

const OWNER = '99999999-9999-4999-8999-999999999999';
const A = '33333333-3333-4333-8333-333333333333';
const ENTRY = '22222222-2222-4222-8222-222222222222';
const GOAL = '55555555-5555-4555-8555-555555555555';
const BALANCE_PATH = `/balances/${ENTRY}`;
const ACCOUNT_PATH = `/accounts/${A}`;
const GOAL_PATH = `/goals/${GOAL}`;

const entry = {
  id: ENTRY,
  accountId: A,
  amount: '100',
  recordedAt: '2026-09-11T00:00:00.000Z',
  origin: 'manual',
  transferId: null,
  inflowId: null,
  note: null,
};
const goal = {
  id: GOAL,
  name: 'Car',
  icon: null,
  color: null,
  targetAmount: '500',
  currency: 'USD',
  targetDate: null,
  achievedAt: null,
  sortOrder: 0,
  archivedAt: null,
};

const clients: QueryClient[] = [];
/** The app as it stands after a start: what it registers, and the list of what was refused. */
function start(server: ReturnType<typeof versionedServer>, stored?: DehydratedState) {
  const reads = apiOf((path) =>
    path === '/accounts' ? Response.json([server.row(ACCOUNT_PATH)]) : undefined,
  );
  let closed = false;
  const api = {
    fetch: vi.fn(async (path: string, init?: RequestInit) => {
      if (closed) return new Promise<Response>(() => {});
      if (!onlineManager.isOnline()) throw new TypeError('Failed to fetch');
      /* The switch says by its address what it asks for. */
      const to = /^(.*)\/(un)?archive$/.exec(path);
      if (to) {
        const archivedAt = to[2] ? null : '2026-09-12T00:00:00.000Z';
        return server.edit(to[1]!, { ...init, body: JSON.stringify({ archivedAt }) });
      }
      return init?.method && init.method !== 'GET' ? server.edit(path, init) : reads(path, init);
    }),
  };
  const client = new QueryClient({
    mutationCache: new SessionMutationCache(),
    defaultOptions: {
      ...defaultQueryOptions,
      mutations: { ...defaultQueryOptions.mutations, retryDelay: 0 },
    },
  });
  client.mount();
  clients.push(client);
  registerOfflineWrites(client, api, () => OWNER);
  watchUnsavedWrites(client, () => OWNER);
  if (stored) hydrate(client, stored);
  let hooks!: {
    balance: ReturnType<typeof useEditBalance>;
    account: ReturnType<typeof useUpdateAccount>;
    archive: ReturnType<typeof useArchiveAccount>;
    goal: ReturnType<typeof useUpdateGoal>;
    transfer: ReturnType<typeof useUpdateTransfer>;
    expense: ReturnType<typeof useUpdateExpense>;
    inflow: ReturnType<typeof useUpdateInflow>;
  };
  mount(
    defineComponent({
      setup() {
        hooks = {
          balance: useEditBalance(),
          account: useUpdateAccount(),
          archive: useArchiveAccount(),
          goal: useUpdateGoal(),
          transfer: useUpdateTransfer(),
          expense: useUpdateExpense(),
          inflow: useUpdateInflow(),
        };
        return () => h('i');
      },
    }),
    {
      global: {
        plugins: [[VueQueryPlugin, { queryClient: client }]],
        provide: {
          [API_KEY as unknown as string]: api,
          [OWNER_KEY as unknown as string]: () => OWNER,
        },
      },
    },
  );
  /* What a closed tab had under way is not heard of again. */
  return { client, close: () => void (closed = true), ...hooks };
}
const paused = (client: QueryClient, count: number) =>
  vi.waitFor(() =>
    expect(
      client
        .getMutationCache()
        .getAll()
        .filter((m) => m.state.isPaused),
    ).toHaveLength(count),
  );
const settled = (client: QueryClient) =>
  vi.waitFor(() => expect(client.isMutating()).toBe(0), { timeout: 5000 });
/** The device's copy of the queue, as it goes through IndexedDB. */
const stored = (client: QueryClient) =>
  JSON.parse(JSON.stringify(dehydrate(client))) as DehydratedState;

afterEach(() => {
  onlineManager.setOnline(true);
  for (const client of clients.splice(0)) client.unmount();
});

describe('an edit that lands after a newer one', () => {
  it('leaves the newer sum of a goal: 600, then 700', async () => {
    const server = versionedServer({ [GOAL_PATH]: goal });
    const app = start(server);
    const seen = server.row(GOAL_PATH)!;
    const letGo = server.hold();
    const first = app.goal.update(GOAL, { targetAmount: '600' }, seen);
    await app.goal.update(GOAL, { targetAmount: '700' }, seen);
    letGo();
    await first;
    expect(server.landed.map((l) => [l.body.targetAmount, l.status])).toEqual([
      ['700', 200],
      ['600', 409],
    ]);
    expect(server.row(GOAL_PATH)!.targetAmount).toBe('700');
  });

  it('leaves the newer name of an account', async () => {
    const server = versionedServer({ [ACCOUNT_PATH]: acc(A, 'USD') });
    const app = start(server);
    const seen = server.row(ACCOUNT_PATH)!;
    const letGo = server.hold();
    const first = app.account.update(A, { name: 'First' }, seen);
    await app.account.update(A, { name: 'Second' }, seen);
    letGo();
    await first;
    expect(server.row(ACCOUNT_PATH)!.name).toBe('Second');
  });

  it('leaves the sum they went back to: 600, then 500 as it was', async () => {
    const server = versionedServer({ [GOAL_PATH]: goal });
    const app = start(server);
    const seen = server.row(GOAL_PATH)!;
    const letGo = server.hold();
    const first = app.goal.update(GOAL, { targetAmount: '600' }, seen);
    await app.goal.update(GOAL, { targetAmount: '500' }, seen);
    letGo();
    await first;
    expect(server.row(GOAL_PATH)!.targetAmount).toBe('500');
  });

  it('leaves an account out of the archive once they have taken it back', async () => {
    const server = versionedServer({ [ACCOUNT_PATH]: acc(A, 'USD') });
    const app = start(server);
    const seen = server.row(ACCOUNT_PATH) as never;
    const letGo = server.hold();
    const first = app.archive.setArchived(seen, true);
    await app.archive.setArchived(seen, false);
    letGo();
    await first;
    expect(server.landed.map((l) => [l.body.archivedAt, l.status])).toEqual([
      [null, 200],
      ['2026-09-12T00:00:00.000Z', 409],
    ]);
    expect(server.row(ACCOUNT_PATH)!.archivedAt).toBeNull();
  });

  it('archives an account that was only renamed elsewhere meanwhile, and keeps the name', async () => {
    const server = versionedServer({ [ACCOUNT_PATH]: acc(A, 'USD') });
    const app = start(server);
    const seen = server.row(ACCOUNT_PATH) as never;
    server.elsewhere(ACCOUNT_PATH, { name: 'Second' });
    await app.archive.setArchived(seen, true);
    expect(server.landed.map((l) => l.status)).toEqual([409, 200]);
    expect(server.row(ACCOUNT_PATH)).toMatchObject({
      name: 'Second',
      archivedAt: '2026-09-12T00:00:00.000Z',
    });
  });

  /* The queue sends its writes one by one, so the older one comes from another tab or device. */
  it('leaves the newer balance: 200 from one device, then 300 from another', async () => {
    const server = versionedServer({ [BALANCE_PATH]: entry });
    const app = start(server);
    const seen = server.row(BALANCE_PATH)!;
    const letGo = server.hold();
    const first = app.balance.edit(A, ENTRY, { amount: '200' }, seen).catch((e: unknown) => e);
    await vi.waitFor(() => expect(app.client.isMutating()).toBe(1));
    server.elsewhere(BALANCE_PATH, { amount: '300' });
    letGo();
    const refusal = await first;
    expect(refusal).toBeInstanceOf(RecordChangedError);
    expect(refusal).toMatchObject({
      now: { amount: '300' },
      mine: { amount: '200' },
      fields: ['amount'],
    });
    expect(server.row(BALANCE_PATH)!.amount).toBe('300');
  });

  it('is not a conflict when it is the same edit again, after a lost answer', async () => {
    const server = versionedServer({ [GOAL_PATH]: goal });
    const app = start(server);
    const seen = server.row(GOAL_PATH)!;
    server.lose();
    /* Written with its answer lost, and sent again by the app over the version it was made over. */
    const saved = await app.goal.update(GOAL, { targetAmount: '600' }, seen);
    expect(saved.targetAmount).toBe('600');
    expect(server.landed.map((l) => [l.version, l.status])).toEqual([
      [seen.version, 200],
      [seen.version, 200],
    ]);
    /* Pressed again on the same form, and then with their mind changed: what stands there is their own. */
    await app.goal.update(GOAL, { targetAmount: '600' }, seen);
    await app.goal.update(GOAL, { targetAmount: '650' }, seen);
    expect(server.row(GOAL_PATH)!.targetAmount).toBe('650');
  });
});

describe('edits kept on the device with no connection', () => {
  it.each(['in the tab that made them', 'after a restart'])(
    'reach the server in order, each over the one before: %s',
    async (where) => {
      const server = versionedServer({ [BALANCE_PATH]: entry, [ACCOUNT_PATH]: acc(A, 'USD') });
      let app = start(server);
      const seen = server.row(BALANCE_PATH)!;
      const account = server.row(ACCOUNT_PATH)!;
      onlineManager.setOnline(false);
      for (const amount of ['200', '250', '300'])
        expect(await app.balance.edit(A, ENTRY, { amount }, seen)).toBe('parked');
      for (const name of ['First', 'Second'])
        expect(await app.account.update(A, { name }, account)).toBe('parked');
      await paused(app.client, 5);
      if (where === 'after a restart') {
        const left = stored(app.client);
        app.close();
        for (const client of clients.splice(0)) client.unmount();
        app = start(server, left);
      }
      onlineManager.setOnline(true);
      await app.client.resumePausedMutations();
      await settled(app.client);
      const amounts = server.landed.filter((l) => l.path === BALANCE_PATH && l.status === 200);
      expect(amounts.map((l) => l.body.amount)).toEqual(['200', '250', '300']);
      expect(server.row(BALANCE_PATH)!.amount).toBe('300');
      expect(server.row(ACCOUNT_PATH)!.name).toBe('Second');
      expect(unsavedWrites(app.client)).toEqual([]);
    },
    15000,
  );

  const conflict = async () => {
    const server = versionedServer({ [BALANCE_PATH]: entry });
    const app = start(server);
    onlineManager.setOnline(false);
    await app.balance.edit(A, ENTRY, { amount: '200' }, server.row(BALANCE_PATH)!);
    await paused(app.client, 1);
    server.elsewhere(BALANCE_PATH, { amount: '300' });
    onlineManager.setOnline(true);
    await settled(app.client);
    return { server, app };
  };

  it('are not written over a newer value: the list keeps both', async () => {
    const { server, app } = await conflict();
    expect(server.row(BALANCE_PATH)!.amount).toBe('300');
    expect(unsavedWrites(app.client)).toEqual([
      expect.objectContaining({
        code: 'record_changed',
        changed: {
          now: expect.objectContaining({ amount: '300' }),
          mine: { amount: '200' },
          rest: {},
          fields: ['amount'],
          again: [],
        },
      }),
    ]);
  }, 15000);

  it('are written from the list over the value that was shown there', async () => {
    const { server, app } = await conflict();
    const [card] = unsavedWrites(app.client);
    await retryUnsaved(app.client, card!.id);
    expect(server.row(BALANCE_PATH)!.amount).toBe('200');
    expect(unsavedWrites(app.client)).toEqual([]);
  }, 15000);

  it('are asked about again when the record has changed once more meanwhile', async () => {
    const { server, app } = await conflict();
    const [card] = unsavedWrites(app.client);
    server.elsewhere(BALANCE_PATH, { amount: '400' });
    await expect(retryUnsaved(app.client, card!.id)).rejects.toThrow();
    expect(server.row(BALANCE_PATH)!.amount).toBe('400');
    expect(unsavedWrites(app.client)).toEqual([
      expect.objectContaining({
        id: card!.id,
        changed: expect.objectContaining({ now: expect.objectContaining({ amount: '400' }) }),
      }),
    ]);
  }, 15000);

  it('are let go of, and the newer value stays', async () => {
    const { server, app } = await conflict();
    await keepPresent(app.client, unsavedWrites(app.client)[0]!.id);
    expect(server.row(BALANCE_PATH)!.amount).toBe('300');
    expect(unsavedWrites(app.client)).toEqual([]);
  }, 15000);
});

/** What was found by the review of TASK-172: a record nobody had entered, or a change that was lost. */
describe('an edit that waited while something it goes with was changed elsewhere', () => {
  const ID = '66666666-6666-4666-8666-666666666666';
  const B = '44444444-4444-4444-8444-444444444444';
  type App = ReturnType<typeof start>;
  const waits = async (
    path: string,
    row: Record<string, unknown>,
    edit: (app: App, seen: never) => Promise<unknown>,
    there: Record<string, unknown>,
  ) => {
    const server = versionedServer({ [path]: row });
    const app = start(server);
    onlineManager.setOnline(false);
    await edit(app, server.row(path) as never);
    await paused(app.client, 1);
    server.elsewhere(path, there);
    onlineManager.setOnline(true);
    await settled(app.client);
    const [card] = unsavedWrites(app.client);
    return { server, app, card, now: () => server.row(path)! };
  };
  const transfer = {
    id: ID,
    fromAccountId: A,
    toAccountId: B,
    amountSent: '100',
    amountReceived: '90',
    occurredAt: '2026-09-11T00:00:00.000Z',
    note: null,
    realisedRate: '0.9',
    fee: null,
  };

  it('a name taken from elsewhere does not take the note along', async () => {
    const { app, card, now } = await waits(
      ACCOUNT_PATH,
      acc(A, 'USD'),
      (app, seen) => app.account.update(A, { name: 'Моё', note: 'Моя заметка' }, seen),
      { name: 'Чужое' },
    );
    expect(card!.changed).toMatchObject({ fields: ['name'], rest: { note: 'Моя заметка' } });
    await expect(keepPresent(app.client, card!.id)).resolves.toBe('sent');
    expect(now()).toMatchObject({ name: 'Чужое', note: 'Моя заметка' });
    expect(unsavedWrites(app.client)).toEqual([]);
  }, 15000);

  it('and is not lost without a network either', async () => {
    const { app, card, now } = await waits(
      ACCOUNT_PATH,
      acc(A, 'USD'),
      (app, seen) => app.account.update(A, { name: 'Моё', note: 'Моя заметка' }, seen),
      { name: 'Чужое' },
    );
    onlineManager.setOnline(false);
    await expect(keepPresent(app.client, card!.id)).resolves.toBe('parked');
    expect(unsavedWrites(app.client)).toEqual([]);
    onlineManager.setOnline(true);
    await settled(app.client);
    expect(now()).toMatchObject({ name: 'Чужое', note: 'Моя заметка' });
  }, 15000);

  it('one side of a transfer: the card has both, and writes what it shows', async () => {
    const { app, card, now } = await waits(
      `/transfers/${ID}`,
      transfer,
      (app, seen) => app.transfer.update(ID, { amountSent: '110' }, seen),
      { amountReceived: '95' },
    );
    expect(card!.changed).toMatchObject({
      fields: ['amountSent', 'amountReceived'],
      mine: { amountSent: '110' },
    });
    await retryUnsaved(app.client, card!.id);
    expect(now()).toMatchObject({ amountSent: '110', amountReceived: '95' });
  }, 15000);

  it('an amount by the month over a year', async () => {
    const server = versionedServer({
      [`/expenses/${ID}`]: {
        id: ID,
        categoryId: B,
        name: 'Подписка',
        amount: '10',
        currency: 'EUR',
        period: 'monthly',
        billingDay: 5,
        billingMonth: null,
        isEssential: false,
        activeFrom: '2026-01-01',
        activeTo: null,
      },
    });
    const app = start(server);
    const seen = server.row(`/expenses/${ID}`)!;
    server.elsewhere(`/expenses/${ID}`, { period: 'yearly', billingMonth: 3 });
    await expect(app.expense.update(ID, { amount: '12' }, seen as never)).rejects.toMatchObject({
      fields: ['amount', 'period', 'billingMonth'],
      mine: { amount: '12', period: 'monthly', billingMonth: null },
    });
    expect(server.row(`/expenses/${ID}`)).toMatchObject({ amount: '10', period: 'yearly' });
  });

  it('an inflow that went to another account asks for what has reached it', async () => {
    const { card, now } = await waits(
      `/inflows/${ID}`,
      {
        id: ID,
        incomeSourceId: B,
        amount: '1000',
        currency: 'USD',
        receivedOn: '2026-09-01',
        realisedRateToUsd: null,
        accountId: A,
        creditedAmount: '900',
        realisedRate: '0.9',
        note: null,
      },
      (app, seen) => app.inflow.update(ID, { amount: '1100', creditedAmount: '900' }, [A], seen),
      { accountId: B, creditedAmount: '90000', realisedRate: '90' },
    );
    expect(card!.changed).toMatchObject({ mine: { amount: '1100' }, again: ['creditedAmount'] });
    expect(now()).toMatchObject({ amount: '1000', creditedAmount: '90000' });
  }, 15000);
});

it('edits keep their order after a restart with the clock put back', async () => {
  const server = versionedServer({ [BALANCE_PATH]: entry });
  const seen = server.row(BALANCE_PATH)!;
  onlineManager.setOnline(false);
  let app = start(server);
  await app.balance.edit(A, ENTRY, { amount: '200' }, seen);
  await paused(app.client, 1);
  /* It was made by a clock an hour ahead, and nothing but the device remembers that. */
  const left = stored(app.client);
  const vars = left.mutations[0]!.state.variables as { edit: { at: number } };
  vars.edit.at += 3_600_000;
  app.close();
  for (const client of clients.splice(0)) client.unmount();
  await clearClientCaches();

  app = start(server, left);
  await app.balance.edit(A, ENTRY, { amount: '300' }, { ...seen, amount: '200' } as never);
  await paused(app.client, 2);
  onlineManager.setOnline(true);
  await settled(app.client);
  expect(server.row(BALANCE_PATH)!.amount).toBe('300');
  expect(unsavedWrites(app.client)).toEqual([]);
}, 20000);
