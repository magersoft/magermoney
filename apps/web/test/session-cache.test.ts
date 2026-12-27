import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope, ref, type EffectScope } from 'vue';
import {
  QueryClient,
  dehydrate,
  onlineManager,
  hydrate,
  type DehydratedState,
} from '@tanstack/vue-query';
import { registerOfflineWrites } from '../src/app/offline-writes.js';
import { defaultQueryOptions, replayOfflineMutations } from '../src/app/query.js';
import { bindCacheToSession } from '../src/app/session-cache.js';
import { CACHE_OWNER_KEY } from '../src/shared/api/cache-owner.js';
import type { ApiClient } from '../src/shared/api/client.js';
import { SessionMutationCache } from '../src/shared/api/session-hold.js';
import { unsavedWrites } from '../src/shared/api/unsaved-writes.js';
import { ACCOUNTS_KEY, RECORD_BALANCE_KEY } from '../src/modules/accounts/offline.js';

/**
 * The composition root ties the cache to the session: writes wait while nobody
 * is signed in, the cache is claimed for whoever signs in once it is back from
 * IndexedDB, and their parked writes go out then.
 */

const A = '99999999-9999-4999-8999-999999999999';
const B = '88888888-8888-4888-8888-888888888888';
const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111';
const KEY = '0f8d3c1e-5b7a-4c2d-9e6f-1a2b3c4d5e6f';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const entryDto = {
  id: '44444444-4444-4444-8444-444444444444',
  accountId: ACCOUNT_ID,
  amount: '120',
  recordedAt: '2026-09-11T00:00:00.000Z',
  origin: 'manual',
  transferId: null,
  inflowId: null,
  note: null,
};

/** Who the session store says is signed in. */
const me = ref<string | null>(null);

const clients: QueryClient[] = [];
const scopes: EffectScope[] = [];
const newClient = (api: ApiClient) => {
  const qc = new QueryClient({
    defaultOptions: defaultQueryOptions,
    mutationCache: new SessionMutationCache(),
  });
  qc.mount();
  clients.push(qc);
  registerOfflineWrites(qc, api, () => me.value);
  return qc;
};
const answering = (): ApiClient => ({
  fetch: vi.fn(async (path: string) => {
    if (!onlineManager.isOnline()) throw new TypeError('Failed to fetch');
    return path.endsWith('/balances') ? json(entryDto, 201) : json([]);
  }),
});

async function until(done: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (done()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`Never happened: ${what}`);
}

/** What A's tab left in IndexedDB: A's accounts on screen and a balance parked offline. */
async function storedByA({ stamped = true } = {}): Promise<DehydratedState> {
  me.value = A;
  const qc = newClient(answering());
  qc.setQueryData(ACCOUNTS_KEY, [{ id: ACCOUNT_ID, name: 'Alfa', balance: '100' }]);
  if (stamped) qc.setQueryData(CACHE_OWNER_KEY, A);
  onlineManager.setOnline(false);
  void qc
    .getMutationCache()
    .build(qc, { mutationKey: RECORD_BALANCE_KEY })
    .execute({ ownerId: A, id: ACCOUNT_ID, input: { amount: '120' }, idempotencyKey: KEY })
    .catch(() => undefined);
  await until(() => qc.getMutationCache().getAll()[0]?.state.isPaused === true, 'parked');
  const stored = JSON.parse(JSON.stringify(dehydrate(qc))) as DehydratedState;
  // The tab is gone: it never comes back online, and the session lapses with it.
  qc.unmount();
  onlineManager.setOnline(true);
  me.value = null;
  return stored;
}

/** A start: the persisted cache comes back when `restore` is called, as the plugin's restore would. */
function startWith(stored: DehydratedState) {
  const api = answering();
  const qc = newClient(api);
  let finish!: () => void;
  const restored = new Promise<void>((resolve) => {
    finish = resolve;
  });
  // In a scope of its own, so that its watch on `me` ends with the test.
  const scope = effectScope();
  scopes.push(scope);
  const bound = scope.run(() => bindCacheToSession(qc, () => me.value, restored))!;
  const restore = () => {
    hydrate(qc, stored);
    finish();
  };
  return { qc, api, bound, restore };
}

const balancePosts = (api: ApiClient) =>
  vi.mocked(api.fetch).mock.calls.filter(([path]) => path.endsWith('/balances'));

/** The service worker's copy of the answers: deleting it takes as long as the test says. */
let apiCacheDeleted: Promise<boolean>;
const deleteApiCache = vi.fn((name: string) => {
  void name;
  return apiCacheDeleted;
});
beforeEach(() => {
  apiCacheDeleted = Promise.resolve(true);
  deleteApiCache.mockClear();
  vi.stubGlobal('caches', { delete: deleteApiCache });
});

afterEach(() => {
  vi.unstubAllGlobals();
  onlineManager.setOnline(true);
  me.value = null;
  for (const scope of scopes.splice(0)) scope.stop();
  for (const client of clients.splice(0)) client.unmount();
});

describe(
  'a start on a device where A had parked a write and A’s session lapsed',
  { timeout: 15000 },
  () => {
    it('B, known before the cache is back, finds none of A’s cache once it is', async () => {
      const stored = await storedByA();
      me.value = B;
      const { qc, api, bound, restore } = startWith(stored);

      restore();
      await bound;

      expect(qc.getQueryData(ACCOUNTS_KEY)).toBeUndefined();
      expect(qc.getMutationCache().getAll()).toEqual([]);
      expect(qc.getQueryData(CACHE_OWNER_KEY)).toBe(B);
      await new Promise((r) => setTimeout(r, 50));
      expect(balancePosts(api)).toEqual([]);
    });

    it('B, known before the cache is back, gets nothing of A’s from the service worker either', async () => {
      // Its copy of A's answers would stand in for B's on any request that timed out.
      const stored = await storedByA();
      me.value = B;
      let deleted!: (done: boolean) => void;
      apiCacheDeleted = new Promise((resolve) => {
        deleted = resolve;
      });
      const { bound, restore } = startWith(stored);
      let settled = false;
      void bound.then(() => {
        settled = true;
      });

      restore();
      await new Promise((r) => setTimeout(r, 20));

      expect(deleteApiCache).toHaveBeenCalledWith('api');
      // Nothing is mounted until that copy is gone.
      expect(settled).toBe(false);
      deleted(true);
      await bound;
    });

    it('sends A’s writes only once the service worker’s copy is gone, when the cache did not say whose it was', async () => {
      // Sending them refetches what they touch, and a refetch that fails would be answered from that copy.
      const stored = await storedByA({ stamped: false });
      me.value = A;
      let deleted!: (done: boolean) => void;
      apiCacheDeleted = new Promise((resolve) => {
        deleted = resolve;
      });
      const { api, bound, restore } = startWith(stored);

      restore();
      await new Promise((r) => setTimeout(r, 50));
      expect(deleteApiCache).toHaveBeenCalledWith('api');
      expect(balancePosts(api)).toEqual([]);

      deleted(true);
      await bound;
      await until(() => balancePosts(api).length === 1, 'the parked balance went out');
    });

    it('A, signed in again by then, keeps the service worker’s copy', async () => {
      const stored = await storedByA();
      me.value = A;
      const { bound, restore } = startWith(stored);

      restore();
      await bound;

      expect(deleteApiCache).not.toHaveBeenCalled();
    });

    it('A, signed in again by then, finds the cache and the write goes out', async () => {
      const stored = await storedByA();
      me.value = A;
      const { qc, api, bound, restore } = startWith(stored);

      restore();
      await bound;

      expect(qc.getQueryData(ACCOUNTS_KEY)).toHaveLength(1);
      await until(() => balancePosts(api).length === 1, 'the parked balance went out');
    });

    it('with nobody signed in, sends nothing and keeps everything until someone is', async () => {
      const stored = await storedByA();
      const { qc, api, bound, restore } = startWith(stored);

      restore();
      await bound;
      void replayOfflineMutations(qc);
      await new Promise((r) => setTimeout(r, 50));

      expect(qc.getQueryData(ACCOUNTS_KEY)).toHaveLength(1);
      expect(qc.getMutationCache().getAll()[0]?.state.isPaused).toBe(true);
      expect(balancePosts(api)).toEqual([]);
    });

    it('when B then signs in, A’s cache is gone before anything can read it', async () => {
      const stored = await storedByA();
      const { qc, api, bound, restore } = startWith(stored);
      restore();
      await bound;

      me.value = B;

      // Synchronously: the sign-in screen navigates on as soon as the session is there.
      expect(qc.getQueryData(ACCOUNTS_KEY)).toBeUndefined();
      expect(qc.getMutationCache().getAll()).toEqual([]);
      expect(unsavedWrites(qc)).toEqual([]);
      expect(deleteApiCache).toHaveBeenCalledWith('api');
      await new Promise((r) => setTimeout(r, 50));
      expect(balancePosts(api)).toEqual([]);
    });

    it('when A then signs in, the write goes out without anything else asking', async () => {
      const stored = await storedByA();
      const { qc, api, bound, restore } = startWith(stored);
      restore();
      await bound;

      me.value = A;

      expect(qc.getQueryData(ACCOUNTS_KEY)).toHaveLength(1);
      await until(() => balancePosts(api).length === 1, 'the parked balance went out');
      expect(deleteApiCache).not.toHaveBeenCalled();
    });
  },
);

it('a partially hydrated queue cannot resume on reconnect before a successful restore', async () => {
  const stored = await storedByA();
  me.value = A;
  onlineManager.setOnline(false);
  const { qc, api } = startWith(stored);
  // A later part of hydration can fail, so the session has not claimed it.
  hydrate(qc, stored);
  expect(qc.getMutationCache().getAll()).toHaveLength(1);
  onlineManager.setOnline(true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(balancePosts(api)).toHaveLength(0);
  expect(qc.getMutationCache().getAll()[0]?.state.isPaused).toBe(true);
});
