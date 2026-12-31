import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, onlineManager, type MutationKey } from '@tanstack/vue-query';
import {
  persistQueryClientRestore,
  persistQueryClientSave,
} from '@tanstack/query-persist-client-core';
import type { ApiClient } from '../src/shared/api/client.js';
import { PARKED_OFFLINE, UnreplayableWriteError } from '../src/shared/api/offline-write.js';
import { PENDING_IDS_KEY, pendingId, rememberSentId } from '../src/shared/api/pending-ids.js';
import {
  ACCOUNTS_KEY,
  EDIT_BALANCE_KEY,
  JOURNAL_SCOPE,
  RECORD_BALANCE_KEY,
  registerAccountMutations,
} from '../src/modules/accounts/offline.js';
import { registerIncomeMutations, UPDATE_INFLOW_KEY } from '../src/modules/income/offline.js';
import { registerTransferMutations } from '../src/modules/transfers/offline.js';
import { INFLOW_ID, inflowDto } from './fixtures/income.js';

/**
 * IndexedDB, as the persister sees it through `idb-keyval`: one string per key.
 * The real persister writes into it, so what a previous release left there is
 * exactly what this release reads back.
 */
const idb = vi.hoisted(() => new Map<string, string>());
vi.mock('idb-keyval', () => ({
  get: async (key: string) => idb.get(key),
  set: async (key: string, value: string) => {
    idb.set(key, value);
  },
  update: async (key: string, updater: (stored: string | undefined) => string) => {
    idb.set(key, updater(idb.get(key)));
  },
  del: async (key: string) => {
    idb.delete(key);
  },
}));

const { defaultQueryOptions, persistOptions, persister, replayOfflineMutations } =
  await import('../src/app/query.js');

const OWNER = '99999999-9999-4999-8999-999999999999';
const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111';
const ENTRY_ID = '44444444-4444-4444-8444-444444444444';
/** The key of a balance parked by the previous release. */
const BALANCE_KEY = '0f8d3c1e-5b7a-4c2d-9e6f-1a2b3c4d5e6f';
/** The key of an inflow created offline whose create went out before the release. */
const SENT_CREATE_KEY = '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
/** Whatever the previous release wrote as its version. */
const PREVIOUS_RELEASE = 'previous-release';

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
const accountShownBefore = { id: ACCOUNT_ID, name: 'Alfa', balance: '100' };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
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
/** Everything the composition root registers: a queue spans modules. */
const registerAll = (qc: QueryClient, api: ApiClient) => {
  registerAccountMutations(qc, api, () => OWNER);
  registerTransferMutations(qc, api, () => OWNER);
  registerIncomeMutations(qc, api, () => OWNER);
};
/** A write built from the registered defaults, exactly as a screen's mutation is. */
const park = (qc: QueryClient, key: MutationKey, vars: unknown) => {
  void qc
    .getMutationCache()
    .build(qc, { ...qc.getMutationDefaults(key), mutationKey: key })
    .execute(vars)
    .catch(() => undefined);
};
/** Waits until `count` mutations in the cache report themselves paused. */
async function whenPaused(client: QueryClient, count: number): Promise<void> {
  // The retryer sleeps its back-off before it notices there is no network.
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

/** The two writes the previous release had parked: a balance, and a correction of a receipt under the id the device gave it. */
const balanceAndCorrection: [MutationKey, unknown][] = [
  [
    RECORD_BALANCE_KEY,
    { ownerId: OWNER, id: ACCOUNT_ID, input: { amount: '120' }, idempotencyKey: BALANCE_KEY },
  ],
  [
    UPDATE_INFLOW_KEY,
    { ownerId: OWNER, id: pendingId(SENT_CREATE_KEY), input: { amount: '450' }, accountIds: [] },
  ],
];

/**
 * The tab a release ran before this start: it had the account on screen, a
 * receipt created offline had already gone out, and `writes` were still parked
 * when the tab was closed. Not mounted: the tab is gone, it never comes back online.
 */
async function parkedBy(
  release: string,
  writes: [MutationKey, unknown][],
  /** Writes that release could make and this one no longer knows. */
  retired: (qc: QueryClient) => void = () => undefined,
): Promise<void> {
  const previous = new QueryClient({ defaultOptions: defaultQueryOptions });
  registerAll(previous, offlineFetch);
  retired(previous);
  previous.setQueryData(ACCOUNTS_KEY, [accountShownBefore]);
  rememberSentId(previous, pendingId(SENT_CREATE_KEY), INFLOW_ID);
  onlineManager.setOnline(false);
  for (const [key, vars] of writes) park(previous, key, vars);
  await whenPaused(previous, writes.length);
  await persistQueryClientSave({ queryClient: previous, persister, buster: release });
  onlineManager.setOnline(true);
  // The cache really is there, under that version: what follows is about reading it back.
  const stored = JSON.parse([...idb.values()].join('')) as {
    buster: string;
    clientState: { mutations: unknown[] };
  };
  expect(stored.buster).toBe(release);
  expect(stored.clientState.mutations).toHaveLength(writes.length);
}

afterEach(() => {
  onlineManager.setOnline(true);
  idb.clear();
  for (const client of clients.splice(0)) client.unmount();
});

describe('an app update while writes are parked', () => {
  it('keeps the parked writes and the pending ids, sends them in order, and drops the rest', async () => {
    await parkedBy(PREVIOUS_RELEASE, balanceAndCorrection);

    const fetch = vi.fn(async (_path: string, init?: RequestInit) => {
      if (init?.method === 'POST') return json(entryDto, 201);
      if (init?.method === 'PATCH') return json({ ...inflowDto, amount: '450' });
      return json([]);
    });
    const current = newClient();
    registerAll(current, { fetch });
    await persistQueryClientRestore(persistOptions(current));

    // What the previous release had on screen may not fit this one's code.
    expect(current.getQueryData(ACCOUNTS_KEY)).toBeUndefined();
    expect(current.getQueryData(PENDING_IDS_KEY)).toEqual({
      [pendingId(SENT_CREATE_KEY)]: INFLOW_ID,
    });

    await replayOfflineMutations(current);

    const sent = fetch.mock.calls
      .filter(([, init]) => init?.method !== 'GET')
      .map(([path, init]) => [
        init?.method,
        path,
        new Headers(init?.headers).get('idempotency-key'),
      ]);
    expect(sent).toEqual([
      ['POST', `/accounts/${ACCOUNT_ID}/balances`, BALANCE_KEY],
      ['PATCH', `/inflows/${INFLOW_ID}`, null],
    ]);
    expect(
      current
        .getMutationCache()
        .getAll()
        .map((m) => m.state.status),
    ).toEqual(['success', 'success']);
  }, 15000);

  it('keeps compatible answers through the offline upgrade and its next save, without rollback snapshots', async () => {
    await parkedBy('ec35f93997e6ea317bc1193f798a616d61e8cbae', balanceAndCorrection);
    const current = newClient();
    registerAll(current, offlineFetch);
    const options = persistOptions(current);
    await persistQueryClientRestore(options);
    expect(current.getQueryData(ACCOUNTS_KEY)).toEqual([accountShownBefore]);
    expect(
      current
        .getMutationCache()
        .getAll()
        .map((w) => w.state.context),
    ).toEqual([undefined, undefined]);
    await persistQueryClientSave(options);
    const next = newClient();
    registerAll(next, offlineFetch);
    await persistQueryClientRestore(persistOptions(next));
    expect(next.getQueryData(ACCOUNTS_KEY)).toEqual([accountShownBefore]);
  });

  it('restores the whole cache when the release has not changed', async () => {
    const thisRelease = persistOptions(newClient()).buster ?? '';
    await parkedBy(thisRelease, balanceAndCorrection);

    const current = newClient();
    registerAll(current, offlineFetch);
    await persistQueryClientRestore(persistOptions(current));

    expect(current.getQueryData(ACCOUNTS_KEY)).toEqual([accountShownBefore]);
    expect(current.getMutationCache().getAll()).toHaveLength(2);
  }, 15000);

  it('does not roll a refused write back onto what the previous release had on screen', async () => {
    // The parked correction remembers the account as the previous release
    // showed it. That release's answers are gone; putting its copy back would
    // bring them back, in a shape this release may not read.
    await parkedBy(PREVIOUS_RELEASE, [
      [
        EDIT_BALANCE_KEY,
        { ownerId: OWNER, accountId: ACCOUNT_ID, entryId: ENTRY_ID, input: { amount: '120' } },
      ],
    ]);

    const fetch = vi.fn(async (_path: string, init?: RequestInit) =>
      init?.method === 'PATCH'
        ? json({ code: 'not_newest', message: 'Only the newest entry can be corrected' }, 409)
        : json([]),
    );
    const current = newClient();
    registerAll(current, { fetch });
    await persistQueryClientRestore(persistOptions(current));
    await replayOfflineMutations(current);

    expect(fetch.mock.calls.filter(([, init]) => init?.method === 'PATCH')).toHaveLength(1);
    expect(current.getMutationCache().getAll()[0]?.state.status).toBe('error');
    expect(current.getQueryData(ACCOUNTS_KEY)).toBeUndefined();
  }, 15000);

  it('refuses a parked write this release has no code for, and sends the rest of the queue', async () => {
    // Only possible if a release drops a key that `parked-writes.json` still
    // holds; the contract test is there so it never ships. If it does, the
    // write is neither guessed at nor kept forever: it fails the way a write
    // the server refused fails.
    const RETIRED_KEY = ['accounts', 'retired-write'];
    await parkedBy(
      PREVIOUS_RELEASE,
      [
        [RETIRED_KEY, { ownerId: OWNER, id: ACCOUNT_ID, input: { amount: '777' } }],
        balanceAndCorrection[0]!,
      ],
      (qc) =>
        qc.setMutationDefaults(RETIRED_KEY, {
          ...PARKED_OFFLINE,
          scope: JOURNAL_SCOPE,
          mutationFn: () => Promise.reject(new TypeError('Failed to fetch')),
        }),
    );
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const fetch = vi.fn(async (_path: string, init?: RequestInit) =>
      init?.method === 'POST' ? json(entryDto, 201) : json([]),
    );
    const current = newClient();
    registerAll(current, { fetch });
    await persistQueryClientRestore(persistOptions(current));
    await replayOfflineMutations(current);

    const [retired, balance] = current.getMutationCache().getAll();
    expect(retired?.state.status).toBe('error');
    expect(retired?.state.error).toBeInstanceOf(UnreplayableWriteError);
    // The queue behind it went on: the balance was sent, and nothing else.
    expect(balance?.state.status).toBe('success');
    expect(fetch.mock.calls.filter(([, init]) => init?.method !== 'GET')).toHaveLength(1);
    // Tried once, not retried, and logged by its key, which is all a person
    // debugging it needs; never by what it carried.
    const aboutRetired = logged.mock.calls.filter((call) =>
      JSON.stringify(call).includes('retired-write'),
    );
    expect(aboutRetired).toEqual([[expect.any(String), RETIRED_KEY]]);
    expect(JSON.stringify(logged.mock.calls)).not.toContain('777');
    logged.mockRestore();
  }, 15000);
});
