import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, dehydrate, onlineManager, type MutationKey } from '@tanstack/vue-query';
import {
  persistQueryClient,
  persistQueryClientRestore,
  type PersistedClient,
} from '@tanstack/query-persist-client-core';
import { registerOfflineWrites } from '../src/app/offline-writes.js';
import { ACCOUNTS_KEY, RECORD_BALANCE_KEY } from '../src/modules/accounts/offline.js';
import { CACHE_OWNER_KEY } from '../src/shared/api/cache-owner.js';
import type { ApiClient } from '../src/shared/api/client.js';
import { PENDING_IDS_KEY, rememberSentId } from '../src/shared/api/pending-ids.js';
import { SessionMutationCache } from '../src/shared/api/session-hold.js';
import {
  dismissUnsaved,
  UNSAVED_KEY,
  unsavedWrites,
  type UnsavedWrite,
} from '../src/shared/api/unsaved-writes.js';

/**
 * IndexedDB, as the persister sees it through `idb-keyval`: one string per key.
 * The persister the app uses writes into it.
 */
const idb = vi.hoisted(() => new Map<string, string>());
/** When each save reached it. */
const savedAt = vi.hoisted(() => [] as number[]);
vi.mock('idb-keyval', () => ({
  get: async (key: string) => idb.get(key),
  set: async (key: string, value: string) => {
    idb.set(key, value);
    savedAt.push(Date.now());
  },
  update: async (key: string, updater: (stored: string | undefined) => string) => {
    idb.set(key, updater(idb.get(key)));
    savedAt.push(Date.now());
  },
  del: async (key: string) => {
    idb.delete(key);
  },
}));

const { defaultQueryOptions, PERSIST_MAX_AGE, persistOptions, persister } =
  await import('../src/app/query.js');

/** Where `createAsyncStoragePersister` keeps the cache; devices already have it there. */
const STORAGE_KEY = 'REACT_QUERY_OFFLINE_CACHE';
const SECOND = 1000;
const DAY = 24 * 3_600_000;

const OWNER = '99999999-9999-4999-8999-999999999999';
const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111';
const KEY = '0f8d3c1e-5b7a-4c2d-9e6f-1a2b3c4d5e6f';
const balanceVars = {
  ownerId: OWNER,
  id: ACCOUNT_ID,
  input: { amount: '120', recordedAt: '2026-12-01T09:30:00.000Z' },
  idempotencyKey: KEY,
};
const account = { id: ACCOUNT_ID, name: 'Alfa', balance: '100', currency: 'RUB' };
const refused: UnsavedWrite = {
  id: 'w1',
  mutationKey: RECORD_BALANCE_KEY,
  variables: balanceVars,
  status: 404,
  code: 'NOT_FOUND',
  madeAt: 1,
  refusedAt: 2,
};

/** What IndexedDB holds right now, read back the way the persister would. */
const stored = (): PersistedClient | undefined => {
  const raw = idb.get(STORAGE_KEY);
  return raw === undefined ? undefined : (JSON.parse(raw) as PersistedClient);
};
const storedQuery = (key: readonly unknown[]) =>
  stored()?.clientState.queries.find(
    ({ queryKey }) => JSON.stringify(queryKey) === JSON.stringify(key),
  )?.state.data;

/** No connection: `fetch` rejects before anything reaches the API. */
const offline: ApiClient = {
  fetch: async () => {
    throw new TypeError('Failed to fetch');
  },
};

const clients: QueryClient[] = [];
const stops: (() => void)[] = [];
/**
 * The app's client, mounted and persisted as `VueQueryPlugin` does it. Its
 * writes pause as soon as they find no network: the retryer's back-off is the
 * one wait these tests do not want to sit through.
 */
async function persistedClient(): Promise<QueryClient> {
  const qc = new QueryClient({
    mutationCache: new SessionMutationCache(),
    defaultOptions: {
      ...defaultQueryOptions,
      mutations: { ...defaultQueryOptions.mutations, retryDelay: 0 },
    },
  });
  qc.mount();
  clients.push(qc);
  registerOfflineWrites(qc, offline, () => OWNER);
  const [stop, restored] = persistQueryClient(persistOptions(qc));
  stops.push(stop);
  await restored;
  return qc;
}

/** Lets what is due now happen — promises, zero timeouts — without moving the clock. */
const settle = async () => {
  for (let i = 0; i < 5; i++) await vi.advanceTimersByTimeAsync(0);
};

/**
 * Puts `data` under `key` and lets it reach IndexedDB, stopping at the moment a
 * save carrying it is written. The next save is then inside the second the
 * persister waits between saves: whatever a test changes next would wait it out.
 */
async function savedJustNow(qc: QueryClient, key: readonly unknown[], data: unknown) {
  qc.setQueryData(key, data);
  await settle();
  const written = () =>
    JSON.stringify(storedQuery(key)) === JSON.stringify(data) && savedAt.at(-1) === Date.now();
  for (let i = 0; i < 20 && !written(); i++) await vi.advanceTimersByTimeAsync(100);
  expect(storedQuery(key)).toEqual(data);
  expect(savedAt.at(-1)).toBe(Date.now());
}

const write = (qc: QueryClient, key: MutationKey, vars: unknown) =>
  qc
    .getMutationCache()
    .build(qc, { mutationKey: key })
    .execute(vars)
    .catch(() => undefined);

let now = Date.UTC(2026, 11, 3, 9);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  // A fresh hour for every test: the persister is the app's one instance, and
  // its last save must be well behind each test's first.
  now += 3_600_000;
  vi.setSystemTime(now);
  idb.clear();
  savedAt.length = 0;
});

afterEach(async () => {
  for (const stop of stops.splice(0)) stop();
  for (const qc of clients.splice(0)) qc.unmount();
  onlineManager.setOnline(true);
  await vi.advanceTimersByTimeAsync(10 * SECOND);
  vi.useRealTimers();
});

describe('the cache on its way to IndexedDB', () => {
  it('stores a write parked offline at once, even within a second of the last save', async () => {
    const qc = await persistedClient();
    await savedJustNow(qc, ACCOUNTS_KEY, [account]);

    onlineManager.setOnline(false);
    void write(qc, RECORD_BALANCE_KEY, balanceVars);
    await settle();
    expect(qc.getMutationCache().getAll()[0]?.state.isPaused).toBe(true);

    // The tab may be closed now.
    expect(stored()?.clientState.mutations.map((m) => m.state.variables)).toEqual([balanceVars]);
  });

  it('stores a write removed from the unsaved list at once', async () => {
    const qc = await persistedClient();
    await savedJustNow(qc, UNSAVED_KEY, [refused]);

    dismissUnsaved(qc, refused.id);
    await settle();

    // A reload now must not bring the row back.
    expect(unsavedWrites(qc)).toEqual([]);
    expect(storedQuery(UNSAVED_KEY)).toEqual([]);
  });

  it('stores a cached answer at most once a second, the latest one', async () => {
    // Answers can be fetched again; writing the whole cache on every fetch
    // would cost more than losing a second of them.
    const qc = await persistedClient();
    await savedJustNow(qc, ACCOUNTS_KEY, [account]);
    const renamed = { ...account, name: 'Alfa Bank' };
    const renamedAgain = { ...account, name: 'Alfa-Bank' };

    await vi.advanceTimersByTimeAsync(100);
    qc.setQueryData(ACCOUNTS_KEY, [renamed]);
    qc.setQueryData(ACCOUNTS_KEY, [renamedAgain]);
    await settle();
    expect(storedQuery(ACCOUNTS_KEY)).toEqual([account]);

    await vi.advanceTimersByTimeAsync(SECOND - 100);
    expect(storedQuery(ACCOUNTS_KEY)).toEqual([renamedAgain]);
  });

  it.each([
    ['the page is hidden', () => hide()],
    ['the page is left', () => window.dispatchEvent(new Event('pagehide'))],
  ])('stores what was still waiting when %s', async (_when, leave) => {
    const qc = await persistedClient();
    await savedJustNow(qc, ACCOUNTS_KEY, [account]);
    const renamed = { ...account, name: 'Alfa Bank' };
    qc.setQueryData(ACCOUNTS_KEY, [renamed]);
    await settle();
    expect(storedQuery(ACCOUNTS_KEY)).toEqual([account]);

    leave();
    await settle();

    expect(storedQuery(ACCOUNTS_KEY)).toEqual([renamed]);
  });

  it('does not bring the cache back with a save that was waiting when it was removed', async () => {
    const qc = await persistedClient();
    await savedJustNow(qc, ACCOUNTS_KEY, [account]);
    qc.setQueryData(ACCOUNTS_KEY, [{ ...account, name: 'Alfa Bank' }]);
    await settle();

    await persister.removeClient();
    await vi.advanceTimersByTimeAsync(2 * SECOND);

    expect(stored()).toBeUndefined();
  });
});

/** The page goes to the background: the last moment a phone reliably gives it. */
function hide() {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  document.dispatchEvent(new Event('visibilitychange'));
  Reflect.deleteProperty(document, 'visibilityState');
}

describe('a cache restored after the app was left alone', () => {
  /**
   * What the previous start left in IndexedDB: answers, a write parked
   * offline with the snapshot its optimistic patch took, a refused write
   * kept in the unsaved list, the pending ids and the owner.
   */
  async function leaveCache(age: number): Promise<void> {
    const previous = await persistedClient();
    previous.setQueryData(ACCOUNTS_KEY, [account]);
    previous.setQueryData(UNSAVED_KEY, [refused]);
    previous.setQueryData(CACHE_OWNER_KEY, OWNER);
    rememberSentId(previous, 'pending-x', 'sent-x');
    onlineManager.setOnline(false);
    void write(previous, RECORD_BALANCE_KEY, balanceVars);
    await settle();
    expect(previous.getMutationCache().getAll()[0]?.state).toMatchObject({
      isPaused: true,
      context: expect.anything(),
    });
    idb.set(
      STORAGE_KEY,
      JSON.stringify({
        timestamp: Date.now() - age,
        buster: persistOptions(previous).buster ?? '',
        clientState: dehydrate(previous),
      } satisfies PersistedClient),
    );
    onlineManager.setOnline(true);
  }

  const restore = async () => {
    const qc = new QueryClient({ defaultOptions: defaultQueryOptions });
    clients.push(qc);
    await persistQueryClientRestore(persistOptions(qc));
    return qc;
  };

  it('comes back whole within a week', async () => {
    await leaveCache(PERSIST_MAX_AGE - DAY);

    const qc = await restore();

    expect(qc.getQueryData(ACCOUNTS_KEY)).toEqual([account]);
    expect(qc.getMutationCache().getAll()).toHaveLength(1);
  });

  it('loses its answers after a week, and keeps the writes and what the queue keeps for itself', async () => {
    await leaveCache(PERSIST_MAX_AGE + DAY);

    const qc = await restore();

    expect(qc.getQueryData(ACCOUNTS_KEY)).toBeUndefined();
    const writes = qc.getMutationCache().getAll();
    expect(writes.map((m) => m.state.variables)).toEqual([balanceVars]);
    // Its snapshot is a copy of the answers that are gone; a refusal would roll the screen back onto them.
    expect(writes[0]?.state.context).toBeUndefined();
    expect(unsavedWrites(qc)).toEqual([refused]);
    expect(qc.getQueryData(PENDING_IDS_KEY)).toEqual({ 'pending-x': 'sent-x' });
    expect(qc.getQueryData(CACHE_OWNER_KEY)).toBe(OWNER);
  });
});

it('batches first answers promptly and still throttles refreshes', async () => {
  const qc = await persistedClient();
  await savedJustNow(qc, CACHE_OWNER_KEY, OWNER);
  const count = savedAt.length;
  for (let i = 0; i < 15; ++i) {
    qc.setQueryData(['screen', i], ['first']);
    await vi.advanceTimersByTimeAsync(2);
  }
  await vi.advanceTimersByTimeAsync(100);
  expect(storedQuery(['screen', 14])).toEqual(['first']);
  expect(savedAt.length - count).toBeLessThanOrEqual(2);
  qc.setQueryData(['screen', 14], ['second']);
  await vi.advanceTimersByTimeAsync(250);
  expect(storedQuery(['screen', 14])).toEqual(['first']);
  await vi.advanceTimersByTimeAsync(SECOND);
  expect(storedQuery(['screen', 14])).toEqual(['second']);
});

it('a full navigation after a write cannot restore the old list as fresh', async () => {
  const qc = await persistedClient();
  const key = ['snapshots'];
  await savedJustNow(qc, key, ['old']);
  qc.setQueryData(key, ['old', 'closed']);
  await qc.invalidateQueries({ queryKey: key });
  await settle();
  const reopened = await persistedClient();
  expect(reopened.getQueryState(key)?.isInvalidated).toBe(true);
  expect(reopened.getQueryData(key)).toEqual(['old', 'closed']);
});

/*
 * A save is asynchronous, and a page that is left right after a write may take it along
 * unfinished: a reload, or a phone that closes the app. The copy on the device is then the
 * one from before the write, and by its age alone it is still fresh.
 */
describe('a page left before what it wrote has reached the device', () => {
  type Settle = { resolve: (value: unknown) => void; reject: (reason: unknown) => void };
  const key = ['snapshots'];
  /** Writes, and puts back the copy that was there when the write went out. */
  async function writeAndLeave(answer: () => Promise<unknown>) {
    const qc = await persistedClient();
    qc.setQueryData(PENDING_IDS_KEY, { 'pending-x': 'sent-x' });
    await savedJustNow(qc, key, ['old']);
    const before = idb.get(STORAGE_KEY)!;
    await vi.advanceTimersByTimeAsync(SECOND);
    await qc
      .getMutationCache()
      .build(qc, { mutationFn: answer, retry: false })
      .execute(undefined)
      .catch(() => undefined);
    return { qc, leave: () => void idb.set(STORAGE_KEY, before) };
  }

  it.each([
    ['answered', async () => 'closed'],
    ['with no answer', async () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('a write that was %s makes the older copy one to read again', async (_, answer) => {
    const { leave } = await writeAndLeave(answer);
    leave();

    const reopened = await persistedClient();

    expect(reopened.getQueryData(key)).toEqual(['old']);
    expect(reopened.getQueryState(key)?.isInvalidated).toBe(true);
    // Nobody can read these again.
    expect(reopened.getQueryState(PENDING_IDS_KEY)?.isInvalidated).toBe(false);
  });

  it('a write still on its way does too', async () => {
    const qc = await persistedClient();
    await savedJustNow(qc, key, ['old']);
    await vi.advanceTimersByTimeAsync(SECOND);
    void qc
      .getMutationCache()
      .build(qc, { mutationFn: () => new Promise(() => undefined) })
      .execute(undefined);
    await settle();

    const reopened = await persistedClient();

    expect(reopened.getQueryState(key)?.isInvalidated).toBe(true);
  });

  it.each([
    ['taken', (settle: Settle) => settle.resolve('closed')],
    ['refused', (settle: Settle) => settle.reject(new TypeError('Failed to fetch'))],
  ])('a copy read while the write was on its way is older than its being %s', async (_, end) => {
    const qc = await persistedClient();
    let answer!: Settle;
    const sent = qc
      .getMutationCache()
      .build(qc, {
        mutationFn: () => new Promise((resolve, reject) => (answer = { resolve, reject })),
        retry: false,
      })
      .execute(undefined)
      .catch(() => undefined);
    await vi.advanceTimersByTimeAsync(SECOND);
    await savedJustNow(qc, key, ['old']);
    const before = idb.get(STORAGE_KEY)!;
    await vi.advanceTimersByTimeAsync(SECOND);
    end(answer);
    await sent;
    idb.set(STORAGE_KEY, before);

    const reopened = await persistedClient();

    expect(reopened.getQueryData(key)).toEqual(['old']);
    expect(reopened.getQueryState(key)?.isInvalidated).toBe(true);
  });

  it('a clock put back before the write does not make the older copy a newer one', async () => {
    const qc = await persistedClient();
    await savedJustNow(qc, key, ['old']);
    const before = idb.get(STORAGE_KEY)!;
    vi.setSystemTime(Date.now() - 20 * SECOND);
    await qc
      .getMutationCache()
      .build(qc, { mutationFn: async () => 'closed' })
      .execute(undefined);
    idb.set(STORAGE_KEY, before);

    const reopened = await persistedClient();

    expect(reopened.getQueryData(key)).toEqual(['old']);
    expect(reopened.getQueryState(key)?.isInvalidated).toBe(true);
  });

  it('a copy of the very moment of the write is one to read again', async () => {
    const qc = await persistedClient();
    await savedJustNow(qc, key, ['old']);
    localStorage.setItem('lastWriteAt', String(qc.getQueryState(key)!.dataUpdatedAt));

    const reopened = await persistedClient();

    expect(reopened.getQueryState(key)?.isInvalidated).toBe(true);
  });

  it('what was read after the write is as fresh as it was', async () => {
    const { qc } = await writeAndLeave(async () => 'closed');
    await vi.advanceTimersByTimeAsync(SECOND);
    await savedJustNow(qc, key, ['old', 'closed']);

    const reopened = await persistedClient();

    expect(reopened.getQueryData(key)).toEqual(['old', 'closed']);
    expect(reopened.getQueryState(key)?.isInvalidated).toBe(false);
  });
});
