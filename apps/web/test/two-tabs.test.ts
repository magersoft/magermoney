import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, onlineManager, type MutationKey } from '@tanstack/vue-query';
import {
  persistQueryClient,
  persistQueryClientSave,
  type PersistedClient,
} from '@tanstack/query-persist-client-core';
import { DELETE_TRANSFER_KEY } from '../src/modules/transfers/offline.js';
import { registerOfflineWrites } from '../src/app/offline-writes.js';
import { ACCOUNTS_KEY, RECORD_BALANCE_KEY } from '../src/modules/accounts/offline.js';
import { CACHE_OWNER_KEY, claimCache } from '../src/shared/api/cache-owner.js';
import type { ApiClient } from '../src/shared/api/client.js';
import { SessionMutationCache } from '../src/shared/api/session-hold.js';
import { PENDING_IDS_KEY, rememberSentId } from '../src/shared/api/pending-ids.js';
import {
  dismissUnsaved,
  UNSAVED_KEY,
  unsavedWrites,
  type UnsavedWrite,
} from '../src/shared/api/unsaved-writes.js';

/**
 * IndexedDB as every tab on the device sees it: one store, one string per key.
 * Each call is a transaction, and they run one at a time, as IndexedDB runs
 * the readwrite transactions on one store whichever tab opened them. `update`
 * reads and writes in one transaction; `get` followed by `set` is two, and
 * another tab's can run in between.
 */
const idb = vi.hoisted(() => {
  const data = new Map<string, string>();
  let queue: Promise<unknown> = Promise.resolve();
  const transaction = <T>(step: () => T): Promise<T> => {
    const done = queue.then(step);
    queue = done.catch(() => undefined);
    return done;
  };
  /** Holds every transaction asked for from now on until the returned function is called: IndexedDB is busy. */
  const busy = (): (() => void) => {
    let free!: () => void;
    const freed = new Promise<void>((resolve) => {
      free = resolve;
    });
    queue = queue.then(() => freed);
    return free;
  };
  return { data, transaction, busy };
});
vi.mock('idb-keyval', () => ({
  get: (key: string) => idb.transaction(() => idb.data.get(key)),
  set: (key: string, value: string) =>
    idb.transaction(() => {
      idb.data.set(key, value);
    }),
  update: (key: string, updater: (stored: string | undefined) => string) =>
    idb.transaction(() => {
      idb.data.set(key, updater(idb.data.get(key)));
    }),
  del: (key: string) =>
    idb.transaction(() => {
      idb.data.delete(key);
    }),
}));

const { createPersister, defaultQueryOptions, persistOptions } =
  await import('../src/app/query.js');

/** Where the cache is kept; devices already have it there. */
const STORAGE_KEY = 'REACT_QUERY_OFFLINE_CACHE';
const SECOND = 1000;

const OWNER = '99999999-9999-4999-8999-999999999999';
const SOMEONE_ELSE = '88888888-8888-4888-8888-888888888888';
const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111';
const ENTRY_ID = '44444444-4444-4444-8444-444444444444';

const balance = (amount: string, idempotencyKey: string, ownerId = OWNER) => ({
  ownerId,
  id: ACCOUNT_ID,
  input: { amount, recordedAt: '2026-12-01T09:30:00.000Z' },
  idempotencyKey,
});
const balanceInA = balance('120', '0f8d3c1e-5b7a-4c2d-9e6f-1a2b3c4d5e6f');
const balanceInB = balance('130', '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d');
const account = { id: ACCOUNT_ID, name: 'Alfa', balance: '100', currency: 'RUB' };
const entryDto = {
  id: ENTRY_ID,
  accountId: ACCOUNT_ID,
  amount: '120',
  recordedAt: '2026-12-01T09:30:00.000Z',
  origin: 'manual',
  transferId: null,
  inflowId: null,
  note: null,
};
const refused = (id: string, refusedAt: number, ownerId = OWNER): UnsavedWrite => ({
  id,
  mutationKey: RECORD_BALANCE_KEY,
  variables: balance('140', `${id}-key`, ownerId),
  status: 404,
  code: 'NOT_FOUND',
  madeAt: 1,
  refusedAt,
});

/** Whose session the device holds. Every tab reads the same one, whatever it remembers itself. */
const session: { owner: string | undefined; reads: number } = { owner: undefined, reads: 0 };

/** The device's connection, shared by its tabs: none, until a test brings it back. */
const network = { online: false };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const api: ApiClient = {
  fetch: async (_path, init) => {
    if (!network.online) throw new TypeError('Failed to fetch');
    return init?.method === 'POST' ? json(entryDto, 201) : json([]);
  },
};

interface Tab {
  qc: QueryClient;
  /** The page is hidden: the whole cache is written now (`flushWhenLeaving`, `takeTurns`). */
  hide(): Promise<void>;
  /** The tab hears that the person signed out in another one, or they press "Sign out" `here`. */
  forget(here?: boolean): Promise<void>;
  /** How many times the tab was told that its person is not the one signed in. */
  told: number;
  /** Whether the device took the tab's last save: an app update reloads the tab only then. */
  saved(): boolean;
  /** The tab is closed: what it held in memory is gone, and it saves nothing more. */
  close(): void;
}
const open: Tab[] = [];

/**
 * A tab of the app: its own client, its own persister over the one IndexedDB,
 * restored and claimed for whoever it follows as the app does it. Its writes
 * pause as soon as they find no network, or nobody signed in.
 */
async function openTab(owner: string | null = OWNER, transport = api): Promise<Tab> {
  if (owner !== null) session.owner = owner;
  const qc = new QueryClient({
    defaultOptions: {
      ...defaultQueryOptions,
      mutations: { ...defaultQueryOptions.mutations, retryDelay: 0 },
    },
    mutationCache: new SessionMutationCache().holdWhileSignedOut(() => owner !== null),
  });
  qc.mount();
  registerOfflineWrites(qc, transport, () => owner);
  const persister = createPersister();
  persister.shared.followDevice({
    read: () => {
      session.reads++;
      return session.owner;
    },
    changed: () => tab.told++,
  });
  const options = persistOptions(qc, persister);
  const [stop, restored] = persistQueryClient(options);
  const tab: Tab = {
    qc,
    told: 0,
    saved: persister.shared.lastSaveSucceeded,
    async hide() {
      await persistQueryClientSave(options);
      await persister.flush();
    },
    async forget(here = false) {
      if (here) persister.shared.signsOut(qc.getQueryData(CACHE_OWNER_KEY));
      qc.clear();
      await persister.removeClient();
    },
    close() {
      stop();
      qc.unmount();
      qc.clear();
      open.splice(open.indexOf(tab), 1);
    },
  };
  open.push(tab);
  await restored;
  if (owner !== null) claimCache(qc, owner);
  await settle();
  return tab;
}

/** Lets what is due now happen — promises, zero timeouts — without moving the clock. */
const settle = async () => {
  for (let i = 0; i < 10; i++) await vi.advanceTimersByTimeAsync(0);
};

const write = (qc: QueryClient, key: MutationKey, vars: unknown) =>
  qc
    .getMutationCache()
    .build(qc, { mutationKey: key })
    .execute(vars)
    .catch(() => undefined);

const parkedIn = (qc: QueryClient) =>
  qc
    .getMutationCache()
    .getAll()
    .map((m) => m.state.variables);

/** What IndexedDB holds right now, read back the way the persister would. */
const stored = (): PersistedClient | undefined => {
  const raw = idb.data.get(STORAGE_KEY);
  return raw === undefined ? undefined : (JSON.parse(raw) as PersistedClient);
};
const storedWrites = () => stored()?.clientState.mutations.map((m) => m.state.variables) ?? [];
const storedQuery = (key: readonly unknown[]) =>
  stored()?.clientState.queries.find(
    ({ queryKey }) => JSON.stringify(queryKey) === JSON.stringify(key),
  )?.state.data;

let now = Date.UTC(2026, 11, 3, 9);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  now += 3_600_000;
  vi.setSystemTime(now);
  idb.data.clear();
  session.owner = undefined;
  session.reads = 0;
  network.online = false;
  onlineManager.setOnline(false);
});

afterEach(async () => {
  for (const tab of [...open]) tab.close();
  network.online = true;
  onlineManager.setOnline(true);
  await vi.advanceTimersByTimeAsync(10 * SECOND);
  vi.useRealTimers();
});

describe('two tabs open on one device', () => {
  it('restores an interrupted replay paused even without Web Locks', async () => {
    const a = await openTab(OWNER, {
      fetch: (path, init) =>
        network.online ? new Promise<Response>(() => {}) : api.fetch(path, init),
    });
    void write(a.qc, RECORD_BALANCE_KEY, balanceInA);
    await settle();
    expect(storedWrites()).toHaveLength(1);
    network.online = true;
    onlineManager.setOnline(true);
    await settle();
    expect(a.qc.getMutationCache().getAll()[0]?.state.isPaused).toBe(false);
    a.close();
    const next = await openTab();
    expect(next.qc.getMutationCache().getAll()[0]?.state.isPaused).toBe(true);
    await next.qc.resumePausedMutations();
    expect(next.qc.getMutationCache().getAll()[0]?.state.status).toBe('success');
    await settle();
    expect(storedWrites()).toHaveLength(0);
  });

  it('keeps a write parked in one tab when the other tab saves its cache', async () => {
    const a = await openTab();
    const b = await openTab();

    void write(a.qc, RECORD_BALANCE_KEY, balanceInA);
    await settle();
    expect(storedWrites()).toEqual([balanceInA]);

    // An answer arrives in the other tab, and it saves its cache a second later.
    b.qc.setQueryData(ACCOUNTS_KEY, [account]);
    await vi.advanceTimersByTimeAsync(SECOND);
    expect(storedQuery(ACCOUNTS_KEY)).toEqual([account]);

    a.close();
    const next = await openTab();
    expect(parkedIn(next.qc)).toEqual([balanceInA]);
  });

  it('keeps the writes parked in both tabs, in the order they were made', async () => {
    const a = await openTab();
    const b = await openTab();

    void write(b.qc, RECORD_BALANCE_KEY, balanceInB);
    await settle();
    await vi.advanceTimersByTimeAsync(10);
    void write(a.qc, RECORD_BALANCE_KEY, balanceInA);
    await settle();

    a.close();
    b.close();
    const next = await openTab();
    expect(parkedIn(next.qc)).toEqual([balanceInB, balanceInA]);
  });

  it('keeps the writes of two tabs that save at the same moment', async () => {
    const a = await openTab();
    const b = await openTab();

    // Both have just saved, so a save with nothing new in it waits out the second.
    await vi.advanceTimersByTimeAsync(2 * SECOND);
    for (const tab of [a, b]) tab.qc.setQueryData(ACCOUNTS_KEY, [account]);
    await settle();
    // Both saves are asked for before either has read what is stored.
    const free = idb.busy();
    void write(a.qc, RECORD_BALANCE_KEY, balanceInA);
    void write(b.qc, RECORD_BALANCE_KEY, balanceInB);
    const parked = (qc: QueryClient) => qc.getMutationCache().getAll()[0]?.state.isPaused;
    for (let i = 0; i < 50 && !(parked(a.qc) && parked(b.qc)); i++) await settle();
    expect([parked(a.qc), parked(b.qc)]).toEqual([true, true]);
    await settle();
    free();
    await settle();

    expect(storedWrites()).toHaveLength(2);
    expect(storedWrites()).toEqual(expect.arrayContaining([balanceInA, balanceInB]));
  });

  it('keeps the unsaved list and the pending ids of one tab when the other saves', async () => {
    const a = await openTab();
    const b = await openTab();
    const inA = refused('wa', 2);
    const inB = refused('wb', 1);

    a.qc.setQueryData<UnsavedWrite[]>(UNSAVED_KEY, [inA]);
    rememberSentId(a.qc, 'pending-x', 'sent-x');
    await settle();
    b.qc.setQueryData<UnsavedWrite[]>(UNSAVED_KEY, [inB]);
    await settle();
    // The tab whose entry is newer saves last.
    a.qc.setQueryData(ACCOUNTS_KEY, [account]);
    await vi.advanceTimersByTimeAsync(SECOND);

    a.close();
    b.close();
    const next = await openTab();
    // Oldest refusal first, as the list keeps them.
    expect(unsavedWrites(next.qc)).toEqual([inB, inA]);
    expect(next.qc.getQueryData(PENDING_IDS_KEY)).toEqual({ 'pending-x': 'sent-x' });
  });

  it('lets a write go once its tab has sent it, though the other tab kept it stored', async () => {
    const a = await openTab();
    const b = await openTab();
    void write(a.qc, RECORD_BALANCE_KEY, balanceInA);
    await settle();
    b.qc.setQueryData(ACCOUNTS_KEY, [account]);
    await vi.advanceTimersByTimeAsync(SECOND);
    expect(storedWrites()).toEqual([balanceInA]);

    network.online = true;
    onlineManager.setOnline(true);
    await settle();
    expect(parkedIn(a.qc)).toEqual([balanceInA]);
    expect(a.qc.getMutationCache().getAll()[0]?.state.status).toBe('success');

    expect(storedWrites()).toEqual([]);
  });

  it('lets a write go once a tab that restored it has sent it', async () => {
    const b = await openTab();
    const before = await openTab();
    void write(before.qc, RECORD_BALANCE_KEY, balanceInA);
    await settle();
    before.close();
    const a = await openTab();
    expect(parkedIn(a.qc)).toEqual([balanceInA]);
    const inB = refused('wb', 1);
    b.qc.setQueryData<UnsavedWrite[]>(UNSAVED_KEY, [inB]);
    await settle();

    network.online = true;
    onlineManager.setOnline(true);
    await settle();
    expect(a.qc.getMutationCache().getAll()[0]?.state.status).toBe('success');

    expect(storedWrites()).toEqual([]);
    expect(storedQuery(UNSAVED_KEY)).toEqual([inB]);
  });

  it('lets an unsaved write go once its tab removed it, though the other tab kept it stored', async () => {
    const a = await openTab();
    const b = await openTab();
    const inA = refused('wa', 2);
    a.qc.setQueryData<UnsavedWrite[]>(UNSAVED_KEY, [inA]);
    await settle();
    b.qc.setQueryData(ACCOUNTS_KEY, [account]);
    await vi.advanceTimersByTimeAsync(SECOND);
    expect(storedQuery(UNSAVED_KEY)).toEqual([inA]);

    dismissUnsaved(a.qc, inA.id);
    await settle();

    expect(storedQuery(UNSAVED_KEY)).toEqual([]);
  });

  it("does not keep another person's writes, unsaved list or pending ids", async () => {
    const a = await openTab();
    const b = await openTab();
    const theirs = await openTab(SOMEONE_ELSE);
    void write(
      theirs.qc,
      RECORD_BALANCE_KEY,
      balance('500', 'c0ffee00-0000-4000-8000-000000000001', SOMEONE_ELSE),
    );
    theirs.qc.setQueryData<UnsavedWrite[]>(UNSAVED_KEY, [refused('wx', 1, SOMEONE_ELSE)]);
    rememberSentId(theirs.qc, 'pending-y', 'sent-y');
    await settle();

    session.owner = OWNER;
    void write(a.qc, RECORD_BALANCE_KEY, balanceInA);
    await settle();
    const inB = refused('wb', 2);
    b.qc.setQueryData<UnsavedWrite[]>(UNSAVED_KEY, [inB]);
    await settle();

    for (const tab of [theirs, a, b]) tab.close();
    const next = await openTab();
    expect(parkedIn(next.qc)).toEqual([balanceInA]);
    expect(unsavedWrites(next.qc)).toEqual([inB]);
    expect(next.qc.getQueryData(PENDING_IDS_KEY)).toBeUndefined();
    expect(next.qc.getQueryData(CACHE_OWNER_KEY)).toBe(OWNER);
  });

  it("adds to the stored person's cache from a tab that follows nobody, and drops nothing", async () => {
    const signedOut = await openTab(null);
    const a = await openTab();
    void write(a.qc, RECORD_BALANCE_KEY, balanceInA);
    await settle();
    // The person's write, held there while nobody is signed in in that tab.
    expect(signedOut.qc.getQueryData(CACHE_OWNER_KEY)).toBeUndefined();
    await vi.advanceTimersByTimeAsync(10);
    void write(signedOut.qc, RECORD_BALANCE_KEY, balanceInB);
    // And one of someone else's, whose session ended there.
    void write(
      signedOut.qc,
      RECORD_BALANCE_KEY,
      balance('500', 'c0ffee00-0000-4000-8000-000000000002', SOMEONE_ELSE),
    );
    await settle();
    expect(
      signedOut.qc
        .getMutationCache()
        .getAll()
        .map((m) => m.state.isPaused),
    ).toEqual([true, true]);

    expect(storedWrites()).toEqual([balanceInA, balanceInB]);
    expect(storedQuery(CACHE_OWNER_KEY)).toBe(OWNER);

    // The same goes for the unsaved writes it keeps for their owners.
    const mine = refused('wm', 1);
    signedOut.qc.setQueryData<UnsavedWrite[]>(UNSAVED_KEY, [mine, refused('wx', 2, SOMEONE_ELSE)]);
    await settle();
    expect(storedQuery(UNSAVED_KEY)).toEqual([mine]);
  });

  it('keeps everything when neither the tab nor the stored cache says whose it is', async () => {
    const a = await openTab(null);
    const b = await openTab(null);
    void write(a.qc, RECORD_BALANCE_KEY, balanceInA);
    await settle();
    expect(storedWrites()).toEqual([balanceInA]);

    b.qc.setQueryData(ACCOUNTS_KEY, [account]);
    await settle();
    expect(storedQuery(ACCOUNTS_KEY)).toEqual([account]);

    expect(storedWrites()).toEqual([balanceInA]);
  });

  it("does not hand another person's pending ids to whoever signs in next", async () => {
    const signedOut = await openTab(null);
    const theirs = await openTab(SOMEONE_ELSE);
    void write(
      theirs.qc,
      RECORD_BALANCE_KEY,
      balance('500', 'c0ffee00-0000-4000-8000-000000000001', SOMEONE_ELSE),
    );
    rememberSentId(theirs.qc, 'pending-y', 'sent-y');
    await settle();
    // The tab that follows nobody saves; then the person signs in in a new one.
    signedOut.qc.setQueryData(ACCOUNTS_KEY, [account]);
    await vi.advanceTimersByTimeAsync(SECOND);
    expect(storedQuery(ACCOUNTS_KEY)).toBeDefined();
    theirs.close();
    signedOut.close();
    const next = await openTab();
    expect(parkedIn(next.qc)).toEqual([]);
    expect(next.qc.getQueryData(PENDING_IDS_KEY)).toBeUndefined();
  });

  it.each([
    ['has no state', { mutationKey: RECORD_BALANCE_KEY }],
    ['is null', null],
  ])('restores the writes it can read when one stored write %s', async (_what, unreadable) => {
    const before = await openTab();
    void write(before.qc, RECORD_BALANCE_KEY, balanceInA);
    await settle();
    before.close();
    const cache = stored()!;
    cache.clientState.mutations.push(unreadable as never);
    idb.data.set(STORAGE_KEY, JSON.stringify(cache));

    const a = await openTab();

    expect(parkedIn(a.qc)).toEqual([balanceInA]);
  });

  it('restores what it can read when one stored query is not one', async () => {
    const before = await openTab();
    void write(before.qc, RECORD_BALANCE_KEY, balanceInA);
    await settle();
    before.close();
    const cache = stored()!;
    cache.clientState.queries.push(null as never);
    idb.data.set(STORAGE_KEY, JSON.stringify(cache));

    const a = await openTab();

    expect(parkedIn(a.qc)).toEqual([balanceInA]);
    expect(a.qc.getQueryData(CACHE_OWNER_KEY)).toBe(OWNER);
  });

  it("keeps the other tab's writes it can read when one stored write has no state", async () => {
    const a = await openTab();
    const b = await openTab();
    void write(a.qc, RECORD_BALANCE_KEY, balanceInA);
    await settle();
    const cache = stored()!;
    cache.clientState.mutations.push({ mutationKey: RECORD_BALANCE_KEY } as never);
    idb.data.set(STORAGE_KEY, JSON.stringify(cache));

    b.qc.setQueryData(ACCOUNTS_KEY, [account]);
    await vi.advanceTimersByTimeAsync(SECOND);
    expect(storedQuery(ACCOUNTS_KEY)).toEqual([account]);

    expect(storedWrites()).toEqual([balanceInA]);
  });

  it('saves its writes after opening on a stored value it cannot read', async () => {
    const buster = persistOptions(new QueryClient()).buster;
    idb.data.set(
      STORAGE_KEY,
      JSON.stringify({
        timestamp: Date.now(),
        buster,
        clientState: { mutations: {}, queries: [] },
      }),
    );
    const a = await openTab();

    void write(a.qc, RECORD_BALANCE_KEY, balanceInA);
    await settle();

    expect(storedWrites()).toEqual([balanceInA]);
  });

  it.each([
    ['is not JSON', 'not json'],
    ['is not a cache', '{}'],
    [
      'holds a cache of another shape',
      JSON.stringify({ clientState: { mutations: {}, queries: [] } }),
    ],
    [
      'holds writes of another shape',
      JSON.stringify({ clientState: { mutations: [null], queries: [] } }),
    ],
  ])('replaces a stored value that %s with its own cache', async (_what, value) => {
    const a = await openTab();
    idb.data.set(STORAGE_KEY, value);

    void write(a.qc, RECORD_BALANCE_KEY, balanceInA);
    await settle();

    expect(storedWrites()).toEqual([balanceInA]);
  });
});

describe('private answers in the shared snapshot', () => {
  const transfers = ['transfers', 'all'];
  const goals = ['goals'];
  const save = () => vi.advanceTimersByTimeAsync(SECOND);

  it('keeps the other window’s transfers when Home opens Goals', async () => {
    const home = await openTab();
    const other = await openTab();
    other.qc.setQueryData(transfers, ['one', 'two']);
    await save();
    expect(storedQuery(transfers)).toEqual(['one', 'two']);
    other.close();
    home.qc.setQueryData(goals, []);
    await save();
    home.close();
    const offline = await openTab();
    expect(offline.qc.getQueryData(goals)).toEqual([]);
    expect(offline.qc.getQueryData(transfers)).toEqual(['one', 'two']);
  });

  it('keeps the newest answer and an invalidation despite a stale window saving last', async () => {
    const a = await openTab();
    a.qc.setQueryData(transfers, ['old']);
    await save();
    const b = await openTab();
    a.qc.setQueryData(transfers, ['new']);
    await save();
    b.qc.setQueryData(goals, []);
    await save();
    expect(storedQuery(transfers)).toEqual(['new']);
    const c = await openTab();
    await a.qc.invalidateQueries({ queryKey: transfers });
    await save();
    c.qc.setQueryData(goals, ['another']);
    await save();
    expect((await openTab()).qc.getQueryState(transfers)?.isInvalidated).toBe(true);
    a.qc.setQueryData(transfers, ['refetched']);
    await save();
    expect((await openTab()).qc.getQueryState(transfers)?.isInvalidated).toBe(false);
  });

  it('a failed refresh in a stale tab cannot bring a deleted transfer back offline', async () => {
    const a = await openTab();
    a.qc.setQueryData(transfers, ['deleted']);
    await save();
    const b = await openTab();
    a.qc.setQueryData(transfers, []);
    await save();
    expect(storedQuery(transfers)).toEqual([]);
    await expect(
      b.qc.fetchQuery({
        queryKey: transfers,
        queryFn: async () => {
          throw new Error('refresh failed');
        },
        networkMode: 'always',
        staleTime: 0,
        retry: false,
      }),
    ).rejects.toThrow('refresh failed');
    await save();
    const offline = await openTab();
    expect(offline.qc.getQueryData(transfers)).toEqual([]);
    expect(offline.qc.getQueryState(transfers)?.isInvalidated).toBe(true);
  });

  it('does not republish a removed answer from either window', async () => {
    const a = await openTab();
    a.qc.setQueryData(transfers, ['old']);
    await save();
    const b = await openTab();
    a.qc.removeQueries({ queryKey: transfers });
    await save();
    expect(storedQuery(transfers)).toBeUndefined();
    b.qc.setQueryData(goals, []);
    await save();
    expect(storedQuery(transfers)).toBeUndefined();
  });

  it.each(['owner', 'release', 'age', 'sign-out'])(
    'never carries an old answer past a change of %s',
    async (change) => {
      const a = await openTab();
      const b = await openTab();
      a.qc.setQueryData(transfers, ['old']);
      await save();
      const snapshot = stored()!;
      if (change === 'release') snapshot.buster = 'previous';
      if (change === 'age') snapshot.timestamp -= 8 * 86400000;
      idb.data.set(STORAGE_KEY, JSON.stringify(snapshot));
      if (change === 'owner') {
        session.owner = SOMEONE_ELSE;
        claimCache(b.qc, SOMEONE_ELSE);
      }
      if (change === 'sign-out') await a.forget();
      b.qc.setQueryData(goals, []);
      await save();
      expect(storedQuery(goals)).toEqual([]);
      expect(storedQuery(transfers)).toBeUndefined();
    },
  );
});

it('applies a local invalidation to the other tab’s committed data', async () => {
  const key = ['transfers', 'all'];
  const first = await openTab();
  first.qc.setQueryData(key, ['first']);
  await vi.advanceTimersByTimeAsync(SECOND);
  const second = await openTab();
  second.qc.setQueryData(key, ['second']);
  await vi.advanceTimersByTimeAsync(SECOND);
  await first.qc.invalidateQueries({ queryKey: key });
  await vi.advanceTimersByTimeAsync(SECOND);
  expect(storedQuery(key)).toEqual(['second']);
  expect((await openTab()).qc.getQueryState(key)?.isInvalidated).toBe(true);
  second.qc.setQueryData(key, ['after write']);
  await vi.advanceTimersByTimeAsync(SECOND);
  first.qc.setQueryData(['goals'], []);
  await vi.advanceTimersByTimeAsync(SECOND);
  expect((await openTab()).qc.getQueryState(key)?.isInvalidated).toBe(false);
});

describe('removing a transfer across saves', () => {
  const all = ['transfers', 'all'];
  const filtered = ['transfers', ACCOUNT_ID];
  const row = { id: ENTRY_ID, amountSent: '1', amountReceived: '1' };
  const save = () => vi.advanceTimersByTimeAsync(SECOND);

  it.each([0, -3600000])(
    'keeps an edit and ignores the unchanged peer at offset %i',
    async (offset) => {
      const a = await openTab();
      a.qc.setQueryData(all, [row]);
      await save();
      const b = await openTab();
      vi.setSystemTime(now + offset);
      a.qc.setQueryData(all, []);
      await save();
      b.qc.setQueryData(['goals'], []);
      await save();
      expect((await openTab()).qc.getQueryData(all)).toEqual([]);
    },
  );

  it.each([true, false])(
    'drops an unseen filter even when the delete is parked (online %s)',
    async (online) => {
      const a = await openTab();
      a.qc.setQueryData(all, [row]);
      await save();
      const b = await openTab();
      b.qc.setQueryData(filtered, [row]);
      b.qc.setQueryData(['goals'], []);
      await save();
      b.close();
      a.qc.setQueryData(all, [row]);
      await save();
      expect(storedQuery(filtered)).toHaveLength(1);
      network.online = online;
      onlineManager.setOnline(online);
      vi.setSystemTime(now - 3600000);
      void write(a.qc, DELETE_TRANSFER_KEY, { ownerId: OWNER, id: ENTRY_ID });
      await save();
      a.close();
      const next = await openTab();
      expect(next.qc.getQueryData(filtered)).toBeUndefined();
      expect(next.qc.getQueryData(all)).toEqual([]);
      expect(next.qc.getQueryData(['goals'])).toEqual([]);
      expect(parkedIn(next.qc)).toHaveLength(online ? 0 : 1);
    },
  );

  it('expires disk-only answers individually despite a recent save', async () => {
    const a = await openTab();
    const b = await openTab();
    b.qc.setQueryData(filtered, [row], { updatedAt: now - 8 * 86400000 });
    b.qc.setQueryData(['goals'], []);
    await save();
    expect(storedQuery(filtered)).toHaveLength(1);
    a.qc.setQueryData(all, []);
    await save();
    expect(storedQuery(filtered)).toBeUndefined();
    expect(storedQuery(['goals'])).toEqual([]);
  });
});

describe('a tab that missed a change of owner', () => {
  const balanceOfB = { ...balanceInB, ownerId: SOMEONE_ELSE };
  const goals = ['goals'];
  const later = () => vi.advanceTimersByTimeAsync(2 * SECOND);

  /** A's tab is open, B signed in elsewhere, parked a balance and closed the app. */
  async function missedSwitch() {
    const a = await openTab();
    a.qc.setQueryData(ACCOUNTS_KEY, [account]);
    await later();
    const b = await openTab(SOMEONE_ELSE);
    void write(b.qc, RECORD_BALANCE_KEY, balanceOfB);
    await settle();
    b.close();
    expect(storedQuery(CACHE_OWNER_KEY)).toBe(SOMEONE_ELSE);
    expect(storedWrites()).toEqual([balanceOfB]);
    return { a, snapshot: idb.data.get(STORAGE_KEY)! };
  }
  const goOnline = async () => {
    network.online = true;
    onlineManager.setOnline(true);
    await settle();
  };

  it.each([
    ['goes to the background', (a: Tab) => a.hide()],
    [
      'gets a late answer',
      async (a: Tab) => {
        a.qc.setQueryData(goals, []);
        await later();
      },
    ],
    [
      'wakes a day later',
      async (a: Tab) => {
        await vi.advanceTimersByTimeAsync(24 * 3_600_000);
        await a.hide();
      },
    ],
    [
      'parks a write of its own',
      async (a: Tab) => {
        void write(a.qc, RECORD_BALANCE_KEY, balanceInA);
        await settle();
      },
    ],
  ])('leaves the next owner’s queue as it is when it %s', async (_how, act) => {
    const { a, snapshot } = await missedSwitch();

    await act(a);

    expect(idb.data.get(STORAGE_KEY)).toBe(snapshot);
    expect(a.told).toBeGreaterThan(0);
    expect(a.saved()).toBe(false);
    a.close();
    const sent: unknown[] = [];
    const next = await openTab(SOMEONE_ELSE, {
      fetch: async (path, init) => {
        if (network.online && init?.method === 'POST') sent.push(init.body);
        return api.fetch(path, init);
      },
    });
    expect(parkedIn(next.qc)).toEqual([balanceOfB]);
    await goOnline();
    await next.qc.resumePausedMutations();
    expect(sent).toHaveLength(1);
    expect(storedWrites()).toEqual([]);
  });

  it.each(['lapsed', 'signed out'])(
    'leaves the snapshot alone once the next owner has %s too',
    async (how) => {
      const { a, snapshot } = await missedSwitch();
      session.owner = undefined;
      if (how === 'signed out') idb.data.delete(STORAGE_KEY);

      await a.hide();

      expect(idb.data.get(STORAGE_KEY)).toBe(how === 'lapsed' ? snapshot : undefined);
      expect(a.told).toBe(1);
    },
  );

  it('does not bring back a cache its person cleared by signing out in another tab', async () => {
    const a = await openTab();
    a.qc.setQueryData(ACCOUNTS_KEY, [account]);
    await later();
    const other = await openTab();
    session.owner = undefined;
    await other.forget();
    expect(stored()).toBeUndefined();

    a.qc.setQueryData(goals, []);
    await later();

    expect(stored()).toBeUndefined();
  });

  it('gives way when the previous tab saves first and the next owner after it', async () => {
    const a = await openTab();
    void write(a.qc, RECORD_BALANCE_KEY, balanceInA);
    await settle();
    const b = await openTab(SOMEONE_ELSE);
    // Both saves are asked for before either is written, the old tab's first.
    const free = idb.busy();
    const hidden = a.hide();
    void write(b.qc, RECORD_BALANCE_KEY, balanceOfB);
    await settle();
    free();
    await hidden;
    await later();

    expect(storedWrites()).toEqual([balanceOfB]);
    expect(storedQuery(CACHE_OWNER_KEY)).toBe(SOMEONE_ELSE);
  });

  it('takes the cache over again once its person has signed back in', async () => {
    const { a } = await missedSwitch();
    session.owner = OWNER;

    a.qc.setQueryData(goals, []);
    await later();

    expect(storedQuery(CACHE_OWNER_KEY)).toBe(OWNER);
    expect(storedQuery(goals)).toEqual([]);
    expect(storedWrites()).toEqual([]);
    expect(a.told).toBe(0);
    expect(a.saved()).toBe(true);
  });

  it('remembers what a write touched while the device refused to store it', async () => {
    const { a } = await missedSwitch();
    void write(a.qc, RECORD_BALANCE_KEY, balanceInA);
    a.qc.setQueryData(['transfers', 'all'], []);
    await later();
    expect(a.saved()).toBe(false);
    const back = await openTab(OWNER);
    back.qc.setQueryData(['transfers', 'one account'], ['may be gone']);
    await later();
    expect(storedQuery(['transfers', 'one account'])).toEqual(['may be gone']);

    await a.hide();

    expect(a.saved()).toBe(true);
    expect(storedQuery(['transfers', 'one account'])).toBeUndefined();
  });

  it('does not call a save done when the device failed it', async () => {
    const a = await openTab();
    await later();
    expect(a.saved()).toBe(true);
    const report = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(idb, 'transaction').mockRejectedValueOnce(new DOMException('', 'QuotaExceededError'));

    await a.hide();

    expect(a.saved()).toBe(false);
    expect(report).toHaveBeenCalledWith(
      'Could not save the cache on the device',
      'QuotaExceededError',
    );
    await a.hide();
    expect(a.saved()).toBe(true);
    vi.restoreAllMocks();
  });

  it('keeps the next owner’s queue when word of the sign-out comes late', async () => {
    const { a, snapshot } = await missedSwitch();

    await a.forget();

    expect(idb.data.get(STORAGE_KEY)).toBe(snapshot);
  });

  it('clears the device for a person who signs out here before the tab has caught up', async () => {
    const a = await openTab();
    a.qc.setQueryData(ACCOUNTS_KEY, [account]);
    await later();
    (await openTab(SOMEONE_ELSE)).close();
    vi.setSystemTime(Date.now() + SECOND);
    (await openTab(OWNER)).close();
    expect(storedQuery(CACHE_OWNER_KEY)).toBe(OWNER);

    await a.forget(true);

    expect(stored()).toBeUndefined();
  });

  it('leaves the next owner’s queue when the previous person signs out in the old tab', async () => {
    const { a, snapshot } = await missedSwitch();

    await a.forget(true);

    expect(idb.data.get(STORAGE_KEY)).toBe(snapshot);
  });

  it('keeps what its person wrote after the sign-out it hears of late', async () => {
    const a = await openTab();
    (await openTab(SOMEONE_ELSE)).close();
    vi.setSystemTime(Date.now() + SECOND);
    const back = await openTab(OWNER);
    void write(back.qc, RECORD_BALANCE_KEY, balanceInB);
    await settle();
    back.close();
    session.owner = undefined;

    await a.forget();

    expect(storedWrites()).toEqual([balanceInB]);
  });

  it('keeps its person’s refused writes through a switch there and back', async () => {
    const a = await openTab();
    const card = refused('wa', 1);
    a.qc.setQueryData<UnsavedWrite[]>(UNSAVED_KEY, [card]);
    await settle();
    (await openTab(SOMEONE_ELSE)).close();
    vi.setSystemTime(Date.now() + SECOND);
    (await openTab(OWNER)).close();
    expect(storedQuery(UNSAVED_KEY) ?? []).toEqual([]);

    await a.hide();

    expect(storedQuery(UNSAVED_KEY)).toEqual([card]);
  });

  it('reads the session only to replace another person’s cache, or to start one', async () => {
    const a = await openTab();
    const b = await openTab();
    session.reads = 0;

    a.qc.setQueryData(goals, ['a']);
    await later();
    void write(b.qc, RECORD_BALANCE_KEY, balanceInB);
    await settle();
    await a.hide();
    await b.hide();

    expect(storedQuery(goals)).toEqual(['a']);
    expect(storedWrites()).toEqual([balanceInB]);
    expect(session.reads).toBe(0);
  });
});
