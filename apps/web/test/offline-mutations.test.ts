import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  QueryClient,
  dehydrate,
  hydrate,
  onlineManager,
  type DehydratedState,
} from '@tanstack/vue-query';
import { defaultQueryOptions } from '../src/app/query.js';
import { ApiError } from '../src/shared/api/client.js';
import { PARKED_OFFLINE } from '../src/shared/api/offline-write.js';
import {
  ACCOUNTS_KEY,
  RECORD_BALANCE_KEY,
  UPDATE_ACCOUNT_KEY,
  registerAccountMutations,
} from '../src/modules/accounts/index.js';
import { CREATE_INFLOW_KEY, registerIncomeMutations } from '../src/modules/income/offline.js';
import {
  CREATE_TRANSFER_KEY,
  registerTransferMutations,
} from '../src/modules/transfers/offline.js';
import { typedBody } from './fixtures/typed-body.js';

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111';
const OWNER = '99999999-9999-4999-8999-999999999999';
const OTHER_ACCOUNT = '33333333-3333-4333-8333-333333333333';
const entry = {
  id: '22222222-2222-4222-8222-222222222222',
  accountId: ACCOUNT_ID,
  amount: '99',
  recordedAt: '2026-09-11T00:00:00.000Z',
  origin: 'manual',
  transferId: null,
  inflowId: null,
  note: null,
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Mounted, as `VueQueryPlugin` mounts it: an unmounted client never hears the browser come back online. */
const newClient = () => {
  const client = new QueryClient({ defaultOptions: defaultQueryOptions });
  client.mount();
  clients.push(client);
  return client;
};
const clients: QueryClient[] = [];
/** Waits for the mutation the cache is holding to report itself paused. */
async function whenPaused(client: QueryClient): Promise<void> {
  // The retryer sleeps its back-off before it notices there is no network, so
  // the pause can be a second away.
  for (let i = 0; i < 400; i++) {
    if (
      client
        .getMutationCache()
        .getAll()
        .some((m) => m.state.isPaused)
    )
      return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('The mutation never paused');
}

afterEach(() => {
  onlineManager.setOnline(true);
  for (const client of clients.splice(0)) client.unmount();
});

describe('mutations made offline', () => {
  it('pauses a network failure of a write registered for the queue, and finishes it on reconnect', async () => {
    // Only a registered write waits for the connection; any other fails at once (online-only-writes.test.ts).
    const client = newClient();
    onlineManager.setOnline(false);
    let attempts = 0;
    const settled = client
      .getMutationCache()
      .build(client, {
        ...PARKED_OFFLINE,
        mutationFn: async () => {
          attempts += 1;
          // What `fetch` itself rejects with when there is no network.
          if (attempts === 1) throw new TypeError('Failed to fetch');
          return 'recorded';
        },
      })
      .execute(undefined);

    await whenPaused(client);
    expect(attempts).toBe(1);

    onlineManager.setOnline(true);
    await expect(settled).resolves.toBe('recorded');
    expect(attempts).toBe(2);
  }, 15000);

  it('never retries an answer the server actually gave', async () => {
    const client = newClient();
    let attempts = 0;
    const settled = client
      .getMutationCache()
      .build(client, {
        mutationFn: async () => {
          attempts += 1;
          throw new ApiError(400, 'recorded_in_future', 'A balance cannot be dated in the future');
        },
      })
      .execute(undefined);

    await expect(settled).rejects.toBeInstanceOf(ApiError);
    expect(attempts).toBe(1);
  });

  /** An account may go to the archive while the write waits: it was active when this was pressed. */
  const PRESSED = '2026-09-11T08:00:00.000Z';

  it('replays a recordBalance that was persisted while the tab was closed', async () => {
    // --- The tab that went offline: the mutation pauses and is dehydrated ---
    const offline = newClient();
    registerAccountMutations(
      offline,
      {
        fetch: async () => {
          throw new TypeError('Failed to fetch');
        },
      },
      () => OWNER,
    );
    onlineManager.setOnline(false);
    void offline
      .getMutationCache()
      .build(offline, {
        ...offline.getMutationDefaults(RECORD_BALANCE_KEY),
        mutationKey: RECORD_BALANCE_KEY,
      })
      .execute({ ownerId: OWNER, id: ACCOUNT_ID, input: { amount: '99', activeAt: PRESSED } })
      .catch(() => undefined);
    await whenPaused(offline);
    const persisted = JSON.parse(JSON.stringify(dehydrate(offline))) as DehydratedState;
    expect(persisted.mutations).toHaveLength(1);

    // --- The next tab: the defaults are registered, the cache is restored, the POST goes out ---
    onlineManager.setOnline(true);
    const fetch = vi.fn(async (path: string, init?: RequestInit) => {
      if (init?.method === 'POST') return json(entry, 201);
      return json([]);
    });
    const restored = newClient();
    registerAccountMutations(restored, { fetch }, () => OWNER);
    hydrate(restored, persisted);
    await restored.resumePausedMutations();

    const post = fetch.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(post?.[0]).toBe(`/accounts/${ACCOUNT_ID}/balances`);
    expect(JSON.parse(post?.[1]?.body as string)).toMatchObject({
      amount: '99',
      activeAt: PRESSED,
    });
    // The pause waits out the retryer's back-off before anything is dehydrated.
  }, 15000);

  /*
   * The colour of a card is changed in exactly the place you have no signal —
   * on a train, looking at the account. It is parked like a balance, and unlike
   * a balance it is safe to replay: it sets a field rather than adding a row.
   */
  it('replays an account edit that was persisted while the tab was closed, and shows it meanwhile', async () => {
    const offline = newClient();
    offline.setQueryData(ACCOUNTS_KEY, [{ id: ACCOUNT_ID, name: 'Alfa', colorway: null }]);
    registerAccountMutations(
      offline,
      {
        fetch: async () => {
          throw new TypeError('Failed to fetch');
        },
      },
      () => OWNER,
    );
    onlineManager.setOnline(false);
    void offline
      .getMutationCache()
      .build(offline, {
        ...offline.getMutationDefaults(UPDATE_ACCOUNT_KEY),
        mutationKey: UPDATE_ACCOUNT_KEY,
      })
      .execute({ ownerId: OWNER, id: ACCOUNT_ID, input: { colorway: 'teal' } })
      .catch(() => undefined);
    await whenPaused(offline);

    /* The card is already teal on every screen, with the PATCH still parked. */
    expect(offline.getQueryData(ACCOUNTS_KEY)).toEqual([
      { id: ACCOUNT_ID, name: 'Alfa', colorway: 'teal' },
    ]);

    const persisted = JSON.parse(JSON.stringify(dehydrate(offline))) as DehydratedState;
    expect(persisted.mutations).toHaveLength(1);

    onlineManager.setOnline(true);
    const fetch = vi.fn(async (path: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') return json({ id: ACCOUNT_ID, colorway: 'teal' });
      return json([]);
    });
    const restored = newClient();
    registerAccountMutations(restored, { fetch }, () => OWNER);
    hydrate(restored, persisted);
    await restored.resumePausedMutations();

    const patch = fetch.mock.calls.find(([, init]) => init?.method === 'PATCH');
    expect(patch?.[0]).toBe(`/accounts/${ACCOUNT_ID}`);
    expect(JSON.parse(patch?.[1]?.body as string)).toEqual({ colorway: 'teal' });
  }, 15000);

  it('refuses to replay a write that belongs to another account', async () => {
    // The tab was signed out and signed in as someone else while the write was
    // parked: sending it now would file this money in the wrong journal.
    const fetch = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>(async () =>
      json(entry, 201),
    );
    const client = newClient();
    registerAccountMutations(client, { fetch }, () => 'somebody-else');

    const settled = client
      .getMutationCache()
      .build(client, {
        ...client.getMutationDefaults(RECORD_BALANCE_KEY),
        mutationKey: RECORD_BALANCE_KEY,
      })
      .execute({ ownerId: OWNER, id: ACCOUNT_ID, input: { amount: '99' } });

    await expect(settled).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends the write without the owner id in the body', async () => {
    const fetch = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>(async () =>
      json(entry, 201),
    );
    const client = newClient();
    registerAccountMutations(client, { fetch }, () => OWNER);

    await client
      .getMutationCache()
      .build(client, {
        ...client.getMutationDefaults(RECORD_BALANCE_KEY),
        mutationKey: RECORD_BALANCE_KEY,
      })
      .execute({ ownerId: OWNER, id: ACCOUNT_ID, input: { amount: '99' } });

    const post = fetch.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(typedBody(post?.[1]?.body)).toEqual({ amount: '99' });
  });
});

/**
 * The three writes that are parked offline. Each is built from the defaults the
 * composition root registers, exactly as a restored mutation is.
 */
const parkable = [
  {
    name: 'a balance',
    key: RECORD_BALANCE_KEY,
    register: registerAccountMutations,
    vars: (idempotencyKey: string) => ({
      ownerId: OWNER,
      id: ACCOUNT_ID,
      input: { amount: '99' },
      idempotencyKey,
    }),
  },
  {
    name: 'a transfer',
    key: CREATE_TRANSFER_KEY,
    register: registerTransferMutations,
    vars: (idempotencyKey: string) => ({
      ownerId: OWNER,
      input: { fromAccountId: ACCOUNT_ID, toAccountId: OTHER_ACCOUNT, amountSent: '5' },
      idempotencyKey,
    }),
  },
  {
    name: 'an inflow',
    key: CREATE_INFLOW_KEY,
    register: registerIncomeMutations,
    vars: (idempotencyKey: string) => ({
      ownerId: OWNER,
      input: { incomeSourceId: OTHER_ACCOUNT, amount: '5' },
      idempotencyKey,
    }),
  },
] as const;

const KEY = '0f8d3c1e-5b7a-4c2d-9e6f-1a2b3c4d5e6f';
const keyOf = (init?: RequestInit) => new Headers(init?.headers).get('idempotency-key');

describe('every attempt of one write carries one key', () => {
  it.each(parkable)(
    'retries $name whose answer was lost under the key it was first sent with',
    async ({ key, register, vars }) => {
      const client = newClient();
      const keys: (string | null)[] = [];
      register(
        client,
        {
          fetch: async (_path, init) => {
            if (init?.method !== 'POST') return json([]);
            keys.push(keyOf(init));
            // The first one reached the server; only its answer was lost.
            if (keys.length === 1) throw new TypeError('Failed to fetch');
            return json({}, 201);
          },
        },
        () => OWNER,
      );

      await client
        .getMutationCache()
        .build(client, { ...client.getMutationDefaults(key), mutationKey: key })
        .execute(vars(KEY) as never)
        .catch(() => undefined);

      expect(keys).toEqual([KEY, KEY]);
    },
    15000,
  );

  it.each(parkable)(
    'replays $name parked in IndexedDB under the key its first attempt carried',
    async ({ key, register, vars }) => {
      const offline = newClient();
      const parked: (string | null)[] = [];
      const replayed: (string | null)[] = [];
      register(
        offline,
        {
          fetch: async (_path, init) => {
            parked.push(keyOf(init));
            throw new TypeError('Failed to fetch');
          },
        },
        () => OWNER,
      );
      onlineManager.setOnline(false);
      void offline
        .getMutationCache()
        .build(offline, { ...offline.getMutationDefaults(key), mutationKey: key })
        .execute(vars(KEY) as never)
        .catch(() => undefined);
      await whenPaused(offline);
      const persisted = JSON.parse(JSON.stringify(dehydrate(offline))) as DehydratedState;

      onlineManager.setOnline(true);
      const restored = newClient();
      register(
        restored,
        {
          fetch: async (_path, init) => {
            if (init?.method === 'POST') replayed.push(keyOf(init));
            return json({}, 201);
          },
        },
        () => OWNER,
      );
      hydrate(restored, persisted);
      await restored.resumePausedMutations();

      // The parked tab, still mounted here, retries too once the shared online
      // flag flips back; whatever it sent, it sent under the same key.
      expect(parked.length).toBeGreaterThan(0);
      expect(new Set(parked)).toEqual(new Set([KEY]));
      expect(replayed).toEqual([KEY]);
    },
    15000,
  );
});
