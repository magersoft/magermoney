import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  QueryClient,
  VueQueryPlugin,
  dehydrate,
  hydrate,
  onlineManager,
  type DehydratedState,
} from '@tanstack/vue-query';
import { mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import { SessionMutationCache } from '@/shared/api/session-hold';
import { registerOfflineWrites } from '../src/app/offline-writes.js';
import { defaultQueryOptions } from '../src/app/query.js';
import { clearClientCaches } from '../src/shared/cache/client-caches.js';
import { ApiError } from '../src/shared/api/client.js';
import {
  deletionOver,
  editOver,
  RecordChangedError,
  sendDeletion,
  sendEdit,
} from '../src/shared/api/edits.js';
import {
  dismissUnsaved,
  keepPresent,
  retryUnsaved,
  unsavedWrites,
  watchUnsavedWrites,
} from '../src/shared/api/unsaved-writes.js';
import { API_KEY, OWNER_KEY } from '../src/shared/api/use-api.js';
import {
  useDeleteBalance,
  useEditBalance,
} from '../src/modules/accounts/application/use-record-balance.js';
import { useDeleteInflow } from '../src/modules/income/application/use-inflow-mutations.js';
import {
  useDeleteTransfer,
  useUpdateTransfer,
} from '../src/modules/transfers/application/use-transfer-mutations.js';
import './fixtures/change-question.js';
import { acc, apiOf } from './fixtures/income-mount.js';
import { inflowDto } from './fixtures/income.js';
import { versionedServer } from './fixtures/versioned-server.js';

/**
 * A deletion of a record that was changed since the person saw it (TASK-175): a balance
 * of 200 stood in the open sheet, it was 777 on another device, and the 777 went.
 */

const failure = (run: Promise<unknown>) =>
  run.then(
    () => undefined,
    (e: unknown) => e,
  );
const headers = (version: string | undefined): HeadersInit =>
  version ? { 'record-version': version } : {};

beforeEach(async () => {
  await clearClientCaches();
});

describe('a deletion over the version the person saw', () => {
  const PATH = '/goals/1';
  const goal = { id: '1', name: 'Car', targetAmount: '200', currency: 'USD', note: null };
  const open = (row: Record<string, unknown> = goal) => {
    const server = versionedServer({ [PATH]: row });
    const write = async (method: string, input: object | undefined, version?: string) => {
      const res = await server.edit(PATH, {
        method,
        headers: headers(version),
        ...(input ? { body: JSON.stringify(input) } : {}),
      });
      if (res.ok) return res.status === 204 ? undefined : ((await res.json()) as object);
      const { code, current } = (await res.json()) as { code: string; current?: object };
      throw new ApiError(res.status, code, 'x', undefined, undefined, undefined, current);
    };
    return {
      ...server,
      seen: () => server.row(PATH)! as { version: string },
      gone: () => !server.has(PATH),
      del: (seen: object) =>
        sendDeletion(deletionOver('goals/1', seen), (version) =>
          write('DELETE', undefined, version),
        ),
      patch: (seen: object, input: object) =>
        sendEdit(
          editOver('goals/1', seen, input),
          input,
          (mine, version) => write('PATCH', mine, version) as Promise<object>,
        ),
    };
  };

  it('is refused when it was changed elsewhere, and says what it was and what it is', async () => {
    const api = open();
    const seen = api.seen();
    api.elsewhere(PATH, { targetAmount: '777' });
    const e = await failure(api.del(seen));
    expect(e).toBeInstanceOf(RecordChangedError);
    expect(e).toMatchObject({
      now: { targetAmount: '777' },
      mine: { targetAmount: '200' },
      fields: ['targetAmount'],
      rest: {},
      again: [],
    });
    expect(api.seen()).toMatchObject({ targetAmount: '777' });
  });

  it('goes over the changed one once the person has seen it', async () => {
    const api = open();
    const seen = api.seen();
    api.elsewhere(PATH, { targetAmount: '777' });
    const e = (await failure(api.del(seen))) as RecordChangedError;
    await api.del(e.now!);
    expect(api.gone()).toBe(true);
    expect(api.landed.map((l) => l.status)).toEqual([409, 204]);
  });

  it('is asked about once more when it is changed again meanwhile', async () => {
    const api = open();
    const seen = api.seen();
    api.elsewhere(PATH, { targetAmount: '777' });
    const first = (await failure(api.del(seen))) as RecordChangedError;
    api.elsewhere(PATH, { targetAmount: '778' });
    const second = await failure(api.del(first.now!));
    expect(second).toMatchObject({ mine: { targetAmount: '777' }, now: { targetAmount: '778' } });
    expect(api.gone()).toBe(false);
  });

  it('needs no answer when the record reads as it did, whatever its version', async () => {
    const api = open();
    const seen = api.seen();
    api.elsewhere(PATH, {});
    await api.del(seen);
    expect(api.gone()).toBe(true);
    expect(api.landed.map((l) => l.status)).toEqual([409, 204]);
  });

  it('asks about a field that nobody named in the question as well', async () => {
    const api = open();
    const seen = api.seen();
    api.elsewhere(PATH, { note: 'keep this' });
    expect(await failure(api.del(seen))).toMatchObject({ fields: ['note'], mine: { note: null } });
  });

  it('shows the amount too when only its currency is another one', async () => {
    const api = open();
    const seen = api.seen();
    api.elsewhere(PATH, { currency: 'EUR' });
    expect(await failure(api.del(seen))).toMatchObject({
      fields: ['currency', 'targetAmount'],
      mine: { currency: 'USD', targetAmount: '200' },
    });
  });

  it('does not ask about a change of their own that was still on its way', async () => {
    const api = open();
    const seen = api.seen();
    await api.patch(seen, { targetAmount: '300' });
    /* The screen has not heard of its version yet. */
    await api.del({ ...seen, targetAmount: '300' });
    expect(api.gone()).toBe(true);
  });

  it('does not ask about their own change whose answer was lost', async () => {
    const api = open();
    const seen = api.seen();
    api.lose();
    await failure(api.patch(seen, { targetAmount: '300' }));
    expect(api.seen()).toMatchObject({ targetAmount: '300' });
    await api.del({ ...seen });
    expect(api.landed.map((l) => l.status)).toEqual([200, 409, 204]);
  });

  it('names only what somebody else has changed beside their own change', async () => {
    const api = open();
    const seen = api.seen();
    api.elsewhere(PATH, { name: 'Boat' });
    /* It goes again over the other name, so the answer has the work of both. */
    await api.patch(seen, { targetAmount: '300' });
    expect(await failure(api.del(seen))).toMatchObject({ fields: ['name'], mine: { name: 'Car' } });
    expect(api.gone()).toBe(false);
  });

  it('does not ask about what the server has worked out from their own change', async () => {
    const seen = { version: '1', name: 'Pay', amount: '100', creditedAmount: '90', note: null };
    /* Somebody else has written the note, so the answer has the work of both. */
    const now = { ...seen, version: '3', amount: '300', creditedAmount: '270', note: 'keep' };
    const refused = (of: object) =>
      Promise.reject(new ApiError(409, 'record_changed', 'x', undefined, undefined, undefined, of));
    const input = { amount: '300' };
    await sendEdit(editOver('inflows/1', seen, input), input, (_, version) =>
      version === '1' ? refused({ ...seen, version: '2', note: 'keep' }) : Promise.resolve(now),
    );
    const e = await failure(sendDeletion(deletionOver('inflows/1', seen), () => refused(now)));
    expect(e).toMatchObject({ fields: ['note'] });
  });

  it('asks when somebody has written over their own change', async () => {
    const api = open();
    const seen = api.seen();
    await api.patch(seen, { targetAmount: '300' });
    api.elsewhere(PATH, { targetAmount: '777' });
    expect(await failure(api.del({ ...seen, targetAmount: '300' }))).toMatchObject({
      mine: { targetAmount: '300' },
      now: { targetAmount: '777' },
    });
    expect(api.gone()).toBe(false);
  });

  it('goes without a version where the server has none', async () => {
    const api = open();
    await api.del({ ...api.seen(), version: undefined });
    expect(api.landed.map((l) => [l.version, l.status])).toEqual([[null, 204]]);
  });

  it('says the version of the amount as well where it is kept beside the record', async () => {
    const api = open({ ...goal, versionWithAmount: '5.9' });
    await api.del(api.seen());
    expect(api.landed[0]!.version).toBe('5.9');
  });

  it('gives up on a record that changes under every try, and deletes nothing', async () => {
    const api = open();
    const stamp = deletionOver('goals/1', api.seen());
    let tries = 0;
    const e = await failure(
      sendDeletion(stamp, () => {
        tries += 1;
        api.elsewhere(PATH, {});
        return Promise.reject(
          new ApiError(409, 'record_changed', 'x', undefined, undefined, undefined, api.seen()),
        );
      }),
    );
    expect(e).toBeInstanceOf(RecordChangedError);
    expect(tries).toBe(3);
    expect(api.gone()).toBe(false);
  });

  it('passes any other refusal on', async () => {
    const refusal = new ApiError(409, 'entry_not_latest', 'x');
    const e = await failure(
      sendDeletion(deletionOver('goals/1', { version: '1' }), () => Promise.reject(refusal)),
    );
    expect(e).toBe(refusal);
  });
});

const OWNER = '99999999-9999-4999-8999-999999999999';
const A = '33333333-3333-4333-8333-333333333333';
const B = '66666666-6666-4666-8666-666666666666';
const entry = {
  id: '22222222-2222-4222-8222-222222222222',
  accountId: A,
  amount: '200',
  recordedAt: '2026-09-11T00:00:00.000Z',
  origin: 'manual',
  transferId: null,
  inflowId: null,
  note: null,
};
const transfer = {
  id: '55555555-5555-4555-8555-555555555555',
  fromAccountId: A,
  toAccountId: B,
  amountSent: '200',
  amountReceived: '200',
  occurredAt: '2026-09-11T00:00:00.000Z',
  note: null,
  realisedRate: null,
  fee: '0',
};
const inflow = { ...inflowDto, amount: '200', accountId: A, creditedAmount: '200' };

const clients: QueryClient[] = [];
function start(server: ReturnType<typeof versionedServer>, stored?: DehydratedState) {
  const reads = apiOf((path) =>
    path === '/accounts' ? Response.json([acc(A, 'USD'), acc(B, 'USD')]) : undefined,
  );
  let closed = false;
  const api = {
    fetch: vi.fn(async (path: string, init?: RequestInit) => {
      if (closed) return new Promise<Response>(() => {});
      if (!onlineManager.isOnline()) throw new TypeError('Failed to fetch');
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
  const hooks = {} as {
    balance: ReturnType<typeof useDeleteBalance>;
    editBalance: ReturnType<typeof useEditBalance>;
    transfer: ReturnType<typeof useDeleteTransfer>;
    editTransfer: ReturnType<typeof useUpdateTransfer>;
    inflow: ReturnType<typeof useDeleteInflow>;
  };
  mount(
    defineComponent({
      setup() {
        Object.assign(hooks, {
          balance: useDeleteBalance(),
          editBalance: useEditBalance(),
          transfer: useDeleteTransfer(),
          editTransfer: useUpdateTransfer(),
          inflow: useDeleteInflow(),
        });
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

afterEach(() => {
  onlineManager.setOnline(true);
  for (const client of clients.splice(0)) client.unmount();
});

const QUEUED = [
  {
    name: 'a balance',
    path: `/balances/${entry.id}`,
    row: entry,
    field: 'amount',
    del: (app: ReturnType<typeof start>, seen: object) => app.balance.remove(seen as never),
  },
  {
    name: 'a transfer',
    path: `/transfers/${transfer.id}`,
    row: transfer,
    field: 'amountSent',
    del: (app: ReturnType<typeof start>, seen: object) => app.transfer.remove(seen as never),
  },
  {
    name: 'an inflow',
    path: `/inflows/${inflow.id}`,
    row: inflow,
    field: 'amount',
    del: (app: ReturnType<typeof start>, seen: object) => app.inflow.remove(seen as never),
  },
];

describe.each(QUEUED)('a deletion of $name kept on the device', ({ path, row, field, del }) => {
  /** Deleted with no connection, and `meanwhile` happens before it comes back. */
  const reconnect = async (meanwhile: object | null, restart = false) => {
    const server = versionedServer({ [path]: row });
    let app = start(server);
    onlineManager.setOnline(false);
    expect(await del(app, server.row(path)!)).toBe('parked');
    await paused(app.client, 1);
    if (restart) {
      const left = JSON.parse(JSON.stringify(dehydrate(app.client))) as DehydratedState;
      app.close();
      for (const client of clients.splice(0)) client.unmount();
      app = start(server, left);
    }
    if (meanwhile) server.elsewhere(path, meanwhile as Record<string, unknown>);
    onlineManager.setOnline(true);
    if (restart) await app.client.resumePausedMutations();
    await settled(app.client);
    return { server, app };
  };

  it.each([false, true])(
    'goes out when nobody has changed it (after a restart: %s)',
    async (restart) => {
      const { server, app } = await reconnect(null, restart);
      expect(server.has(path)).toBe(false);
      expect(server.landed.map((l) => l.status)).toEqual([204]);
      expect(unsavedWrites(app.client)).toEqual([]);
    },
    15000,
  );

  it.each([false, true])(
    'leaves one changed since, and keeps the question (after a restart: %s)',
    async (restart) => {
      const { server, app } = await reconnect({ [field]: '777' }, restart);
      expect(server.row(path)).toMatchObject({ [field]: '777' });
      expect(unsavedWrites(app.client)).toEqual([
        expect.objectContaining({
          code: 'record_changed',
          changed: expect.objectContaining({
            now: expect.objectContaining({ [field]: '777' }),
            mine: expect.objectContaining({ [field]: '200' }),
            rest: {},
          }),
        }),
      ]);
    },
    15000,
  );

  it('is deleted once they have seen what it is now', async () => {
    const { server, app } = await reconnect({ [field]: '777' });
    await retryUnsaved(app.client, unsavedWrites(app.client)[0]!.id);
    expect(server.has(path)).toBe(false);
    expect(unsavedWrites(app.client)).toEqual([]);
  }, 15000);

  it('asks once more when it was changed again before they decided', async () => {
    const { server, app } = await reconnect({ [field]: '777' });
    server.elsewhere(path, { [field]: '778' });
    await failure(retryUnsaved(app.client, unsavedWrites(app.client)[0]!.id));
    expect(server.row(path)).toMatchObject({ [field]: '778' });
    expect(unsavedWrites(app.client)[0]!.changed).toMatchObject({
      now: { [field]: '778' },
      mine: { [field]: '777' },
    });
  }, 15000);

  it.each([
    ['kept', keepPresent],
    ['let go of', dismissUnsaved],
  ])(
    'sends nothing when the record is %s',
    async (_how, letGo) => {
      const { server, app } = await reconnect({ [field]: '777' });
      await letGo(app.client, unsavedWrites(app.client)[0]!.id);
      expect(server.landed).toHaveLength(1);
      expect(server.row(path)).toMatchObject({ [field]: '777' });
      expect(unsavedWrites(app.client)).toEqual([]);
    },
    15000,
  );

  it('is done when somebody else has deleted it first, and when its answer was lost', async () => {
    const server = versionedServer({ [path]: row });
    const app = start(server);
    server.lose();
    expect(await del(app, server.row(path)!)).toBe('sent');
    expect(server.landed.map((l) => l.status)).toEqual([204, 404]);
    expect(unsavedWrites(app.client)).toEqual([]);
  });
});

it('a balance corrected and then deleted without a connection is not asked about', async () => {
  const [{ path, row }] = QUEUED as [(typeof QUEUED)[0]];
  const server = versionedServer({ [path]: row });
  const app = start(server);
  const seen = server.row(path)! as unknown as typeof entry;
  onlineManager.setOnline(false);
  await app.editBalance.edit(A, seen.id, { amount: '300' }, seen);
  await app.balance.remove({ ...seen, amount: '300' } as never);
  await paused(app.client, 2);
  onlineManager.setOnline(true);
  await settled(app.client);
  expect(server.has(path)).toBe(false);
  expect(unsavedWrites(app.client)).toEqual([]);
}, 15000);
