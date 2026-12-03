import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  QueryClient,
  dehydrate,
  hydrate,
  onlineManager,
  type DehydratedState,
  type MutationKey,
} from '@tanstack/vue-query';
import { defaultQueryOptions } from '../src/app/query.js';
import type { ApiClient } from '../src/shared/api/client.js';
import { pendingId } from '../src/shared/api/pending-ids.js';
import {
  DELETE_BALANCE_KEY,
  EDIT_BALANCE_KEY,
  RECORD_BALANCE_KEY,
  registerAccountMutations,
} from '../src/modules/accounts/offline.js';
import {
  CREATE_INFLOW_KEY,
  DELETE_INFLOW_KEY,
  registerIncomeMutations,
  UPDATE_INFLOW_KEY,
} from '../src/modules/income/offline.js';
import {
  CREATE_TRANSFER_KEY,
  DELETE_TRANSFER_KEY,
  registerTransferMutations,
  UPDATE_TRANSFER_KEY,
} from '../src/modules/transfers/offline.js';
import { INFLOW_ID, inflowDto, SOURCE_ID } from './fixtures/income.js';

const OWNER = '99999999-9999-4999-8999-999999999999';
const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ACCOUNT = '33333333-3333-4333-8333-333333333333';
const ENTRY_ID = '44444444-4444-4444-8444-444444444444';
const TRANSFER_ID = '55555555-5555-4555-8555-555555555555';
const KEY = '0f8d3c1e-5b7a-4c2d-9e6f-1a2b3c4d5e6f';

const entryDto = {
  id: ENTRY_ID,
  accountId: ACCOUNT_ID,
  amount: '120',
  recordedAt: '2026-09-11T00:00:00.000Z',
  origin: 'manual',
  transferId: null,
  inflowId: null,
  note: null,
};
const transferDto = {
  id: TRANSFER_ID,
  fromAccountId: ACCOUNT_ID,
  toAccountId: OTHER_ACCOUNT,
  amountSent: '7',
  amountReceived: '7',
  occurredAt: '2026-09-11T00:00:00.000Z',
  note: null,
  realisedRate: null,
  fee: '0',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const noContent = () => new Response(null, { status: 204 });
const offlineFetch: ApiClient = {
  fetch: async () => {
    throw new TypeError('Failed to fetch');
  },
};

const clients: QueryClient[] = [];
/** Mounted, as `VueQueryPlugin` mounts it: an unmounted client never hears the browser come back online. */
const newClient = () => {
  const client = new QueryClient({ defaultOptions: defaultQueryOptions });
  client.mount();
  clients.push(client);
  return client;
};
type Register = (qc: QueryClient, api: ApiClient, signedIn?: () => string | null) => void;
/** Everything the composition root registers, in one go: a queue spans modules. */
const registerAll = (qc: QueryClient, api: ApiClient, signedIn: () => string | null) => {
  registerAccountMutations(qc, api, signedIn);
  registerTransferMutations(qc, api, signedIn);
  registerIncomeMutations(qc, api, signedIn);
};
/** A write built from the registered defaults, exactly as a restored mutation is. */
const run = (qc: QueryClient, key: MutationKey, vars: unknown) =>
  qc
    .getMutationCache()
    .build(qc, { ...qc.getMutationDefaults(key), mutationKey: key })
    .execute(vars);
/** Waits until `count` mutations in the cache report themselves paused. */
async function whenPaused(client: QueryClient, count = 1): Promise<void> {
  // The retryer sleeps its back-off before it notices there is no network, so
  // the pause can be a second away.
  for (let i = 0; i < 400; i++) {
    const paused = client
      .getMutationCache()
      .getAll()
      .filter((m) => m.state.isPaused).length;
    if (paused >= count) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('The mutations never paused');
}
const persist = (qc: QueryClient) => JSON.parse(JSON.stringify(dehydrate(qc))) as DehydratedState;
const bodyOf = (init?: RequestInit) =>
  typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;

afterEach(() => {
  onlineManager.setOnline(true);
  for (const client of clients.splice(0)) client.unmount();
});

/** The six writes this task parks. Each one is what a sheet sends for it. */
const edits = [
  {
    name: 'a corrected balance',
    key: EDIT_BALANCE_KEY,
    register: registerAccountMutations,
    vars: { ownerId: OWNER, accountId: ACCOUNT_ID, entryId: ENTRY_ID, input: { amount: '120' } },
    request: ['PATCH', `/balances/${ENTRY_ID}`, { amount: '120' }],
    answer: () => json(entryDto),
  },
  {
    name: 'a deleted balance',
    key: DELETE_BALANCE_KEY,
    register: registerAccountMutations,
    vars: { ownerId: OWNER, accountId: ACCOUNT_ID, entryId: ENTRY_ID },
    request: ['DELETE', `/balances/${ENTRY_ID}`, undefined],
    answer: noContent,
  },
  {
    name: 'a corrected inflow',
    key: UPDATE_INFLOW_KEY,
    register: registerIncomeMutations,
    vars: { ownerId: OWNER, id: INFLOW_ID, input: { amount: '450' }, accountIds: [] },
    request: ['PATCH', `/inflows/${INFLOW_ID}`, { amount: '450' }],
    answer: () => json({ ...inflowDto, amount: '450' }),
  },
  {
    name: 'a deleted inflow',
    key: DELETE_INFLOW_KEY,
    register: registerIncomeMutations,
    vars: { ownerId: OWNER, id: INFLOW_ID, accountIds: [] },
    request: ['DELETE', `/inflows/${INFLOW_ID}`, undefined],
    answer: noContent,
  },
  {
    name: 'a corrected transfer',
    key: UPDATE_TRANSFER_KEY,
    register: registerTransferMutations,
    vars: { ownerId: OWNER, id: TRANSFER_ID, input: { amountSent: '7' } },
    request: ['PATCH', `/transfers/${TRANSFER_ID}`, { amountSent: '7' }],
    answer: () => json(transferDto),
  },
  {
    name: 'a deleted transfer',
    key: DELETE_TRANSFER_KEY,
    register: registerTransferMutations,
    vars: { ownerId: OWNER, id: TRANSFER_ID },
    request: ['DELETE', `/transfers/${TRANSFER_ID}`, undefined],
    answer: noContent,
  },
] as const satisfies readonly {
  name: string;
  key: MutationKey;
  register: Register;
  vars: object;
  request: readonly [string, string, unknown];
  answer: () => Response;
}[];
const deletes = edits.filter(({ request: [method] }) => method === 'DELETE');

describe('an edit or a delete made offline', () => {
  it.each(edits)(
    'parks $name and sends it from the next tab',
    async ({ key, register, vars, request, answer }) => {
      const offline = newClient();
      register(offline, offlineFetch, () => OWNER);
      onlineManager.setOnline(false);
      void run(offline, key, vars).catch(() => undefined);
      await whenPaused(offline);
      const persisted = persist(offline);
      expect(persisted.mutations).toHaveLength(1);

      onlineManager.setOnline(true);
      const fetch = vi.fn(async (_path: string, init?: RequestInit) =>
        init?.method === request[0] ? answer() : json([]),
      );
      const restored = newClient();
      register(restored, { fetch }, () => OWNER);
      hydrate(restored, persisted);
      await restored.resumePausedMutations();

      const sent = fetch.mock.calls.filter(([, init]) => init?.method === request[0]);
      expect(sent.map(([path, init]) => [init?.method, path, bodyOf(init)])).toEqual([request]);
      // Settled for real, not swallowed by `resumePausedMutations`.
      expect(restored.getMutationCache().getAll()[0]?.state.status).toBe('success');
    },
    15000,
  );

  it.each(edits)(
    "never sends $name under another account's token",
    async ({ key, register, vars, answer }) => {
      const fetch = vi.fn(async () => answer());
      const theirs = newClient();
      register(theirs, { fetch }, () => 'somebody-else');
      await expect(run(theirs, key, vars)).rejects.toThrow();
      expect(fetch).not.toHaveBeenCalled();

      // The same write under its own account does go out: the refusal above is the owner check, not the harness.
      const mine = newClient();
      register(mine, { fetch }, () => OWNER);
      await run(mine, key, vars);
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );
});

describe('a delete whose row is already gone', () => {
  it.each(deletes)(
    'counts $name answered 404 as done: the row is gone either way',
    async ({ key, register, vars }) => {
      const client = newClient();
      register(
        client,
        { fetch: async () => json({ code: 'not_found', message: 'Not found' }, 404) },
        () => OWNER,
      );

      await expect(run(client, key, vars)).resolves.toBeUndefined();
    },
  );

  it.each(deletes)('still fails $name the server refused for another reason', async (d) => {
    const client = newClient();
    d.register(
      client,
      { fetch: async () => json({ code: 'entry_not_latest', message: 'No' }, 409) },
      () => OWNER,
    );

    await expect(run(client, d.key, d.vars)).rejects.toThrow();
  });
});

describe('the writes to a journal', () => {
  it('replay one at a time, in the order they were made, whichever module made them', async () => {
    const made = [
      {
        key: RECORD_BALANCE_KEY,
        vars: { ownerId: OWNER, id: ACCOUNT_ID, input: { amount: '99' }, idempotencyKey: KEY },
        request: `POST /accounts/${ACCOUNT_ID}/balances`,
        answer: () => json({ ...entryDto, amount: '99' }, 201),
      },
      {
        key: CREATE_TRANSFER_KEY,
        vars: {
          ownerId: OWNER,
          input: { fromAccountId: ACCOUNT_ID, toAccountId: OTHER_ACCOUNT, amountSent: '7' },
          idempotencyKey: '1f8d3c1e-5b7a-4c2d-9e6f-1a2b3c4d5e6f',
        },
        request: 'POST /transfers',
        answer: () => json(transferDto, 201),
      },
      {
        key: UPDATE_TRANSFER_KEY,
        vars: { ownerId: OWNER, id: TRANSFER_ID, input: { note: 'rent' } },
        request: `PATCH /transfers/${TRANSFER_ID}`,
        answer: () => json({ ...transferDto, note: 'rent' }),
      },
      {
        key: CREATE_INFLOW_KEY,
        vars: {
          ownerId: OWNER,
          input: { incomeSourceId: SOURCE_ID, amount: '500' },
          idempotencyKey: '2f8d3c1e-5b7a-4c2d-9e6f-1a2b3c4d5e6f',
        },
        request: 'POST /inflows',
        answer: () => json(inflowDto, 201),
      },
      {
        key: DELETE_BALANCE_KEY,
        vars: { ownerId: OWNER, accountId: ACCOUNT_ID, entryId: ENTRY_ID },
        request: `DELETE /balances/${ENTRY_ID}`,
        answer: noContent,
      },
    ];
    const offline = newClient();
    registerAll(offline, offlineFetch, () => OWNER);
    onlineManager.setOnline(false);
    for (const { key, vars } of made) void run(offline, key, vars).catch(() => undefined);
    await whenPaused(offline, made.length);
    const persisted = persist(offline);

    onlineManager.setOnline(true);
    const sent: string[] = [];
    let inFlight = 0;
    let mostInFlight = 0;
    const restored = newClient();
    registerAll(
      restored,
      {
        fetch: async (path, init) => {
          const request = `${init?.method} ${path}`;
          const write = made.find((m) => m.request === request);
          if (!write) return json([]);
          sent.push(request);
          inFlight += 1;
          mostInFlight = Math.max(mostInFlight, inFlight);
          // Each answer takes a moment, so a write that did not wait would overlap it.
          await new Promise((r) => setTimeout(r, 5));
          inFlight -= 1;
          return write.answer();
        },
      },
      () => OWNER,
    );
    hydrate(restored, persisted);
    await restored.resumePausedMutations();

    expect(sent).toEqual(made.map((m) => m.request));
    expect(mostInFlight).toBe(1);
  }, 15000);
});

describe('a receipt recorded offline and then corrected or deleted', () => {
  const create = {
    ownerId: OWNER,
    input: { incomeSourceId: SOURCE_ID, amount: '500' },
    idempotencyKey: KEY,
  };

  it.each([
    {
      name: 'corrected',
      key: UPDATE_INFLOW_KEY,
      vars: { ownerId: OWNER, id: pendingId(KEY), input: { amount: '550' }, accountIds: [] },
      request: `PATCH /inflows/${INFLOW_ID}`,
      answer: () => json({ ...inflowDto, amount: '550' }),
    },
    {
      name: 'deleted',
      key: DELETE_INFLOW_KEY,
      vars: { ownerId: OWNER, id: pendingId(KEY), accountIds: [] },
      request: `DELETE /inflows/${INFLOW_ID}`,
      answer: noContent,
    },
  ])(
    'is $name under the id the server gave it, after the create',
    async ({ key, vars, request, answer }) => {
      const offline = newClient();
      registerIncomeMutations(offline, offlineFetch, () => OWNER);
      onlineManager.setOnline(false);
      void run(offline, CREATE_INFLOW_KEY, create).catch(() => undefined);
      void run(offline, key, vars).catch(() => undefined);
      await whenPaused(offline, 2);
      const persisted = persist(offline);

      onlineManager.setOnline(true);
      const sent: string[] = [];
      const restored = newClient();
      registerIncomeMutations(
        restored,
        {
          fetch: async (path, init) => {
            if (init?.method === 'GET') return json([]);
            sent.push(`${init?.method} ${path}`);
            return init?.method === 'POST' ? json(inflowDto, 201) : answer();
          },
        },
        () => OWNER,
      );
      hydrate(restored, persisted);
      await restored.resumePausedMutations();

      expect(sent).toEqual(['POST /inflows', request]);
    },
    15000,
  );

  it('is not sent at all when the server refused the create: there is nothing to correct', async () => {
    const offline = newClient();
    registerIncomeMutations(offline, offlineFetch, () => OWNER);
    onlineManager.setOnline(false);
    void run(offline, CREATE_INFLOW_KEY, create).catch(() => undefined);
    void run(offline, UPDATE_INFLOW_KEY, {
      ownerId: OWNER,
      id: pendingId(KEY),
      input: { amount: '550' },
      accountIds: [],
    }).catch(() => undefined);
    await whenPaused(offline, 2);
    const persisted = persist(offline);

    onlineManager.setOnline(true);
    const sent: string[] = [];
    const restored = newClient();
    registerIncomeMutations(
      restored,
      {
        fetch: async (path, init) => {
          if (init?.method === 'GET') return json([]);
          sent.push(`${init?.method} ${path}`);
          return json({ code: 'source_inactive', message: 'No' }, 409);
        },
      },
      () => OWNER,
    );
    hydrate(restored, persisted);
    await restored.resumePausedMutations();

    expect(sent).toEqual(['POST /inflows']);
    expect(
      restored
        .getMutationCache()
        .getAll()
        .map((m) => m.state.status),
    ).toEqual(['error', 'error']);
  }, 15000);

  it('finds its row even when the create went out just before the tab was closed', async () => {
    // The create reaches the server; the connection drops before the correction does.
    const first = newClient();
    registerIncomeMutations(
      first,
      {
        fetch: async (_path, init) => {
          if (init?.method === 'POST') return json(inflowDto, 201);
          if (init?.method === 'GET') return json([]);
          throw new TypeError('Failed to fetch');
        },
      },
      () => OWNER,
    );
    await run(first, CREATE_INFLOW_KEY, create);
    onlineManager.setOnline(false);
    void run(first, UPDATE_INFLOW_KEY, {
      ownerId: OWNER,
      id: pendingId(KEY),
      input: { amount: '550' },
      accountIds: [],
    }).catch(() => undefined);
    await whenPaused(first);
    const persisted = persist(first);
    expect(persisted.mutations).toHaveLength(1);

    onlineManager.setOnline(true);
    const sent: string[] = [];
    const restored = newClient();
    registerIncomeMutations(
      restored,
      {
        fetch: async (path, init) => {
          if (init?.method === 'GET') return json([]);
          sent.push(`${init?.method} ${path}`);
          return json({ ...inflowDto, amount: '550' });
        },
      },
      () => OWNER,
    );
    hydrate(restored, persisted);
    await restored.resumePausedMutations();

    expect(sent).toEqual([`PATCH /inflows/${INFLOW_ID}`]);
  }, 15000);
});
