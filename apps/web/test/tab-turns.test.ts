import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  dismissUnsaved,
  retryUnsaved,
  UNSAVED_KEY,
  unsavedWrites,
  type UnsavedWrite,
} from '../src/shared/api/unsaved-writes.js';
import { QueryClient, QueryObserver, onlineManager, type MutationKey } from '@tanstack/vue-query';
import { persistQueryClient, type PersistedClient } from '@tanstack/query-persist-client-core';
import { registerOfflineWrites } from '../src/app/offline-writes.js';
import { describeUnsaved } from '../src/modules/unsaved/application/describe-unsaved.js';
import {
  ACCOUNTS_KEY,
  DELETE_BALANCE_KEY,
  EDIT_BALANCE_KEY,
  RECORD_BALANCE_KEY,
  type DeleteBalanceVars,
  type EditBalanceVars,
} from '../src/modules/accounts/offline.js';
import {
  CREATE_INFLOW_KEY,
  UPDATE_INFLOW_KEY,
  type CreateInflowVars,
  type UpdateInflowVars,
} from '../src/modules/income/offline.js';
import { pendingId } from '../src/shared/api/pending-ids.js';
import { claimCache } from '../src/shared/api/cache-owner.js';
import { clearClientCaches, forgetPreviousAccount } from '../src/shared/cache/client-caches.js';
import type { Written } from '@magermoney/contracts';
import type { ApiClient } from '../src/shared/api/client.js';
import { StorageTimeoutError } from '../src/shared/api/financial-storage.js';
import { SessionMutationCache } from '../src/shared/api/session-hold.js';
import { ThisTab, type DeviceLocks, type TabSignals } from '../src/shared/api/tabs.js';

/**
 * IndexedDB as every tab on the device sees it: one store, one string per key,
 * one transaction at a time whichever tab opened it (as in two-tabs.test.ts).
 */
const idb = vi.hoisted(() => {
  const data = new Map<string, string>();
  let queue: Promise<unknown> = Promise.resolve();
  const transaction = <T>(step: () => T): Promise<T> => {
    const done = queue.then(step);
    queue = done.catch(() => undefined);
    return done;
  };
  return { data, transaction };
});
vi.mock('idb-keyval', () => ({
  get: (key: string) => idb.transaction(() => idb.data.get(key)),
  set: (key: string, value: string) =>
    idb.transaction(() => {
      idb.data.set(key, value);
    }),
  update: (key: string, updater: (stored: string | undefined) => string | undefined) =>
    idb.transaction(() => {
      idb.data.set(key, updater(idb.data.get(key)) as string);
    }),
  del: (key: string) =>
    idb.transaction(() => {
      idb.data.delete(key);
    }),
}));

const {
  createPersister,
  defaultQueryOptions,
  persistOptions,
  replayOfflineMutations,
  sendInTurns,
} = await import('../src/app/query.js');

const STORAGE_KEY = 'REACT_QUERY_OFFLINE_CACHE';

/**
 * The Web Locks of one origin, as every tab sees them: an exclusive lock per
 * name, requests granted in the order they were made, and everything a tab
 * held or asked for let go when it closes.
 */
function originLocks() {
  interface Waiting {
    name: string;
    tab: string;
    grant: () => void;
  }
  const held = new Map<string, string>();
  let waiting: Waiting[] = [];
  const pump = () => {
    for (const w of [...waiting]) {
      if (held.has(w.name)) continue;
      waiting = waiting.filter((x) => x !== w);
      held.set(w.name, w.tab);
      w.grant();
    }
  };
  return {
    forTab(tab: string): DeviceLocks {
      return {
        request: (name, options, callback) =>
          new Promise((resolve, reject) => {
            const run = () => {
              Promise.resolve()
                .then(() => callback({ name, mode: 'exclusive' } as Lock))
                .then(resolve, reject)
                .finally(() => {
                  if (held.get(name) === tab) held.delete(name);
                  pump();
                });
            };
            if (!held.has(name)) {
              held.set(name, tab);
              run();
            } else if (options.ifAvailable) {
              Promise.resolve()
                .then(() => callback(null))
                .then(resolve, reject);
            } else waiting.push({ name, tab, grant: run });
          }),
        query: () =>
          Promise.resolve({
            held: [...held.keys()].map((name) => ({ name, mode: 'exclusive' as const })),
            pending: waiting.map(({ name }) => ({ name, mode: 'exclusive' as const })),
          }),
      };
    },
    /** The tab is gone: the browser lets go of what it held and forgets what it asked for. */
    close(tab: string) {
      for (const [name, holder] of [...held]) if (holder === tab) held.delete(name);
      waiting = waiting.filter((w) => w.tab !== tab);
      pump();
    },
    holds: (name: string) => held.has(name),
  };
}
let locks = originLocks();

/**
 * What the tabs tell each other, delivered to every other tab, never back to
 * the sender — except to a tab that does not hear it: one the browser froze
 * in the background, or one that was busy with something else.
 */
function originChannel() {
  const listeners = new Map<string, () => void>();
  const deaf = new Set<string>();
  return {
    forTab: (tab: string): TabSignals => ({
      post: () => {
        for (const [other, listener] of listeners)
          if (other !== tab && !deaf.has(other)) queueMicrotask(listener);
      },
      listen: (listener) => {
        listeners.set(tab, listener);
        return () => listeners.delete(tab);
      },
    }),
    missesWord: (tab: string) => deaf.add(tab),
  };
}
let channel = originChannel();

const OWNER = '99999999-9999-4999-8999-999999999999';
const SOMEONE_ELSE = '88888888-8888-4888-8888-888888888888';
const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111';
const ENTRY_ID = '44444444-4444-4444-8444-444444444444';

const INFLOW_ID = '55555555-5555-4555-8555-555555555555';
const SOURCE_ID = '66666666-6666-4666-8666-666666666666';
const RECEIPT_KEY = '3c4d5e6f-7a8b-4c9d-8e1f-2a3b4c5d6e7f';
const inflow = (amount: string) => ({
  id: INFLOW_ID,
  incomeSourceId: SOURCE_ID,
  amount,
  currency: 'USD',
  receivedOn: '2026-12-01',
  realisedRateToUsd: null,
  accountId: null,
  creditedAmount: null,
  realisedRate: null,
  note: null,
});
const receipt = (amount: string): CreateInflowVars => ({
  ownerId: OWNER,
  input: { incomeSourceId: SOURCE_ID, amount, currency: 'USD', receivedOn: '2026-12-01' },
  idempotencyKey: RECEIPT_KEY,
});
/** A correction to the receipt above, made before the server had seen it: it names the row by its pending id. */
const receiptCorrection = (amount: string): UpdateInflowVars => ({
  ownerId: OWNER,
  id: pendingId(RECEIPT_KEY),
  input: { amount },
  accountIds: [],
});

const entry = (amount: string) => ({
  id: ENTRY_ID,
  accountId: ACCOUNT_ID,
  amount,
  recordedAt: '2026-12-01T09:30:00.000Z',
  origin: 'manual',
  transferId: null,
  inflowId: null,
  note: null,
});
const balance = (amount: string, idempotencyKey: string, ownerId = OWNER) => ({
  ownerId,
  id: ACCOUNT_ID,
  input: { amount, recordedAt: '2026-12-01T09:30:00.000Z' },
  idempotencyKey,
});
const correction = (amount: string, ownerId = OWNER): EditBalanceVars => ({
  ownerId,
  accountId: ACCOUNT_ID,
  entryId: ENTRY_ID,
  input: { amount },
});

/** What reached the server, in order, and from which tab. Reads are left out. */
interface Sent {
  tab: string;
  method: string;
  path: string;
  body: unknown;
}
let sent: Sent[] = [];
const network = { online: false };
/** Until it is let go, the server takes the requests that arrive and answers none of them. */
let answering: Promise<void> = Promise.resolve();
const holdAnswers = (): (() => void) => {
  let free!: () => void;
  answering = new Promise<void>((resolve) => {
    free = resolve;
  });
  return free;
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** The API as one tab reaches it. */
const apiFor = (tab: string): ApiClient => ({
  fetch: async (path, init) => {
    if (!network.online) throw new TypeError('Failed to fetch');
    const method = init?.method ?? 'GET';
    if (method === 'GET') return json([]);
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    sent.push({ tab, method, path, body });
    await answering;
    if (method === 'DELETE') return new Response(null, { status: 204 });
    const amount = (body as { amount?: string } | undefined)?.amount ?? '0';
    const row = path.startsWith('/inflows') ? inflow(amount) : entry(amount);
    return json(row, method === 'POST' ? 201 : 200);
  },
});

interface Tab {
  name: string;
  qc: QueryClient;
  /** How many writes the tab restored from the device as it opened. */
  restored: number;
  /** The person switches to another tab, or back to this one. */
  hide(): void;
  show(): void;
  /** The person signs out, or another one signs in, as `session-cache.ts` has it. */
  becomes(next: string | null): Promise<void>;
  /** The tab is closed: what it held in memory is gone, and it does nothing more. */
  close(): void;
}
const open: Tab[] = [];

/**
 * A tab of the app, wired as `main.ts` wires it: its own client, its persister
 * over the one IndexedDB, its place among the tabs (Web Locks), restored,
 * claimed and replayed for whoever it follows.
 */
async function openTab(
  name: string,
  owner: string | null = OWNER,
  release = __APP_VERSION__,
  api = apiFor(name),
  expireOnTake = false,
): Promise<Tab> {
  let shown = true;
  const watchers = new Set<() => void>();
  const tab = new ThisTab(
    locks.forTab(name),
    {
      isShown: () => shown,
      subscribe: (listener) => {
        watchers.add(listener);
        return () => watchers.delete(listener);
      },
    },
    channel.forTab(name),
  );
  const qc = new QueryClient({
    defaultOptions: {
      ...defaultQueryOptions,
      mutations: { ...defaultQueryOptions.mutations, retryDelay: 0 },
    },
    mutationCache: new SessionMutationCache().holdWhileSignedOut(() => owner !== null),
  });
  qc.mount();
  registerOfflineWrites(qc, api, () => owner);
  const persister = createPersister(tab);
  if (expireOnTake) {
    const look = persister.shared.look;
    persister.shared.look = async (...args) => {
      const result = await look(...args);
      // The session expires between committing the takeover and hydration.
      if (result.taken.length) owner = null;
      return result;
    };
  }
  const stopTurns = sendInTurns(qc, persister, tab, () => owner);
  const [stop, restoring] = persistQueryClient({
    ...persistOptions(qc, persister),
    buster: release,
  });
  await restoring;
  const restored = qc.getMutationCache().getAll().length;
  if (owner !== null) {
    claimCache(qc, owner);
    await replayOfflineMutations(qc);
  }
  await settle();
  const handle: Tab = {
    name,
    qc,
    restored,
    hide() {
      shown = false;
      for (const w of watchers) w();
    },
    show() {
      shown = true;
      for (const w of watchers) w();
    },
    async becomes(next) {
      owner = next;
      if (next === null) {
        qc.clear();
        await clearClientCaches();
      } else if (claimCache(qc, next)) await forgetPreviousAccount();
      await settle();
    },
    close() {
      stopTurns();
      stop();
      tab.close();
      locks.close(name);
      qc.unmount();
      qc.clear();
      open.splice(open.indexOf(handle), 1);
    },
  };
  open.push(handle);
  return handle;
}

/** Lets what is due now happen — promises, zero timeouts — without moving the clock. */
const settle = async () => {
  for (let i = 0; i < 30; i++) await vi.advanceTimersByTimeAsync(0);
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
    .filter((m) => m.state.status === 'pending')
    .map((m) => m.state.variables);

const stored = (): PersistedClient | undefined => {
  const raw = idb.data.get(STORAGE_KEY);
  return raw === undefined ? undefined : (JSON.parse(raw) as PersistedClient);
};
const storedWrites = () => stored()?.clientState.mutations.map((m) => m.state.variables) ?? [];

const goOnline = async () => {
  network.online = true;
  onlineManager.setOnline(true);
  await settle();
};

let now = Date.UTC(2026, 11, 3, 9);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  now += 3_600_000;
  vi.setSystemTime(now);
  idb.data.clear();
  locks = originLocks();
  channel = originChannel();
  sent = [];
  answering = Promise.resolve();
  network.online = false;
  onlineManager.setOnline(false);
});

afterEach(async () => {
  for (const tab of [...open]) tab.close();
  network.online = true;
  onlineManager.setOnline(true);
  await vi.advanceTimersByTimeAsync(30_000);
  vi.useRealTimers();
});

describe('tabs open on one device send each parked write once, in the order it was made', () => {
  it('does not replace this window’s later balance while its own write is pending', async () => {
    const first = await openTab('first');
    let release!: () => void;
    const second = new Promise<void>((resolve) => {
      release = resolve;
    });
    const reader = await openTab('reader', OWNER, __APP_VERSION__, {
      fetch: async (path, init) => {
        await second;
        return apiFor('reader').fetch(path, init);
      },
    });
    const after = [{ id: ACCOUNT_ID, balance: '150' }];
    const accounts = vi.fn(async () => after);
    reader.qc.setQueryData(ACCOUNTS_KEY, [
      { id: ACCOUNT_ID, balance: '90', balanceRecordedAt: null },
    ]);
    const stop = new QueryObserver(reader.qc, {
      queryKey: ACCOUNTS_KEY,
      queryFn: accounts,
    }).subscribe(() => {});
    void write(first.qc, RECORD_BALANCE_KEY, balance('120', RECEIPT_KEY));
    await settle();
    await vi.advanceTimersByTimeAsync(1);
    void write(reader.qc, RECORD_BALANCE_KEY, balance('150', crypto.randomUUID()));
    await settle();
    await goOnline();
    expect(sent.map((s) => s.tab)).toEqual(['first']);
    expect(reader.qc.getQueryData(ACCOUNTS_KEY)).toMatchObject([{ balance: '150' }]);
    expect(accounts).not.toHaveBeenCalled();
    release();
    await settle();
    expect(sent.map((s) => s.tab)).toEqual(['first', 'reader']);
    expect(reader.qc.getQueryData(ACCOUNTS_KEY)).toEqual(after);
    expect(accounts).toHaveBeenCalledTimes(1);
    stop();
  });

  it('refreshes an uncredited receipt without reading accounts or sources', async () => {
    const reader = await openTab('reader');
    const writer = await openTab('writer');
    const reads: string[] = [];
    const stops = ['accounts', 'inflows', 'income-sources'].map((family) => {
      reader.qc.setQueryData([family], []);
      return new QueryObserver(reader.qc, {
        queryKey: [family],
        queryFn: async () => {
          reads.push(family);
          return [];
        },
      }).subscribe(() => {});
    });
    void write(writer.qc, CREATE_INFLOW_KEY, receipt('120'));
    await settle();
    await goOnline();
    expect(sent).toHaveLength(1);
    expect(reads).toEqual(['inflows']);
    for (const stop of stops) stop();
  });

  it('notices a parked write leaving an older release without a change marker', async () => {
    const writer = await openTab('writer', OWNER, 'previous');
    void write(writer.qc, RECORD_BALANCE_KEY, balance('120', RECEIPT_KEY));
    await settle();
    const reader = await openTab('reader');
    const accounts = vi.fn(async () => ['after']);
    reader.qc.setQueryData(ACCOUNTS_KEY, ['before']);
    const stop = new QueryObserver(reader.qc, {
      queryKey: ACCOUNTS_KEY,
      queryFn: accounts,
    }).subscribe(() => {});
    reader.hide();
    await settle();
    expect(storedWrites()).toHaveLength(1);
    // The old writer has sent the write. It saves no revision metadata.
    writer.close();
    const snapshot = stored()!;
    snapshot.clientState.mutations = [];
    idb.data.set(STORAGE_KEY, JSON.stringify(snapshot));
    await goOnline();
    reader.show();
    await settle();
    expect(reader.qc.getQueryData(ACCOUNTS_KEY)).toEqual(['after']);
    expect(accounts).toHaveBeenCalledTimes(1);
    stop();
  });

  it.each([false, true])(
    'refreshes only changed lists once, even after missing every signal: %s',
    async (asleep) => {
      const reader = await openTab('reader');
      const writer = await openTab('writer', OWNER, 'previous');
      const accounts = vi.fn(async () => ['after']);
      const untouched = vi.fn(async () => []);
      reader.qc.setQueryData(ACCOUNTS_KEY, ['before']);
      reader.qc.setQueryData(['transfers'], []);
      const stop = new QueryObserver(reader.qc, {
        queryKey: ACCOUNTS_KEY,
        queryFn: accounts,
      }).subscribe(() => {});
      const stopOther = new QueryObserver(reader.qc, {
        queryKey: ['transfers'],
        queryFn: untouched,
      }).subscribe(() => {});
      if (asleep) {
        reader.hide();
        channel.missesWord('reader');
      }
      void write(writer.qc, RECORD_BALANCE_KEY, balance('120', RECEIPT_KEY));
      await settle();
      expect(storedWrites()).toHaveLength(1);
      expect(accounts).not.toHaveBeenCalled();
      await goOnline();
      expect(storedWrites()).toHaveLength(0);
      if (asleep) {
        expect(accounts).not.toHaveBeenCalled();
        reader.show();
        await settle();
      }
      expect(reader.qc.getQueryData(ACCOUNTS_KEY)).toEqual(['after']);
      for (let i = 0; i < 3; i++) {
        reader.hide();
        await settle();
        reader.show();
        await settle();
      }
      expect(accounts).toHaveBeenCalledTimes(1);
      expect(untouched).not.toHaveBeenCalled();
      stop();
      stopOther();
    },
  );

  it.each(['last startup read', 'peer closing'])(
    'keeps a write if the session expires during takeover after %s',
    async (when) => {
      const source = await openTab('source');
      const vars = balance('120', RECEIPT_KEY);
      void write(source.qc, RECORD_BALANCE_KEY, vars);
      await settle();
      const read = vi.spyOn(idb.data, 'get');
      try {
        if (when === 'last startup read') {
          source.close();
          const timeout = () => {
            throw new StorageTimeoutError();
          };
          read.mockImplementationOnce(timeout).mockImplementationOnce(timeout);
        }
        const next = await openTab('next', OWNER, __APP_VERSION__, apiFor('next'), true);
        expect(next.restored).toBe(0);
        if (when === 'peer closing') source.close();
        await settle();
        next.qc.setQueryData(ACCOUNTS_KEY, []);
        await vi.advanceTimersByTimeAsync(1500);
        expect(storedWrites()).toEqual([vars]);
        expect(parkedIn(next.qc)).toEqual([vars]);
        await goOnline();
        expect(sent).toHaveLength(0);
        await next.becomes(OWNER);
        await replayOfflineMutations(next.qc);
        await settle();
        expect(sent.map((s) => s.tab)).toEqual(['next']);
        expect(storedWrites()).toEqual([]);
      } finally {
        read.mockRestore();
      }
    },
  );

  it.each([1, 2])(
    'recovers a closed tab’s write offline after %i timed-out reads',
    async (timeouts) => {
      const source = await openTab('source');
      const vars = balance('120', RECEIPT_KEY);
      void write(source.qc, RECORD_BALANCE_KEY, vars);
      await settle();
      source.close();
      const read = vi.spyOn(idb.data, 'get');
      try {
        for (let i = 0; i < timeouts; i++)
          read.mockImplementationOnce(() => {
            throw new StorageTimeoutError();
          });
        const next = await openTab('next');
        expect(next.restored).toBe(0);
        expect(parkedIn(next.qc)).toEqual([vars]);
        expect(storedWrites()).toEqual([vars]);
        expect(sent).toHaveLength(0);
        await goOnline();
        expect(sent.map((s) => s.tab)).toEqual(['next']);
        expect(storedWrites()).toEqual([]);
      } finally {
        read.mockRestore();
      }
    },
  );

  it('keeps an offline write with its hidden tab until that tab closes', async () => {
    const source = await openTab('source');
    const vars = balance('120', RECEIPT_KEY);
    void write(source.qc, RECORD_BALANCE_KEY, vars);
    await settle();
    source.hide();
    const next = await openTab('next');
    expect(parkedIn(next.qc)).toEqual([]);
    expect(parkedIn(source.qc)).toEqual([vars]);
    source.close();
    await settle();
    expect(parkedIn(next.qc)).toEqual([vars]);
    expect(sent).toHaveLength(0);
    await goOnline();
    expect(sent.map((s) => s.tab)).toEqual(['next']);
  });

  it('recovers a parked write when an update reloads the tab during transmission', async () => {
    const key = '0f8d3c1e-5b7a-4c2d-9e6f-1a2b3c4d5e6f';
    // The browser starts the request, but the reload cuts it off before the API receives it.
    const attempts: (string | null)[] = [];
    const old = await openTab('old', OWNER, 'previous', {
      fetch: async (path, init) => {
        if (!network.online) return apiFor('old').fetch(path, init);
        attempts.push(new Headers(init?.headers).get('Idempotency-Key'));
        return new Promise<Response>(() => {});
      },
    });
    void write(old.qc, RECORD_BALANCE_KEY, balance('120', key));
    await settle();
    expect(storedWrites()).toHaveLength(1);
    await goOnline();
    expect(attempts).toEqual([key]);
    expect(old.qc.getMutationCache().getAll()[0]?.state.isPaused).toBe(false);
    old.hide();
    await settle();
    old.close();

    const received: (string | null)[] = [];
    const next = await openTab('next', OWNER, __APP_VERSION__, {
      fetch: (path, init) => {
        received.push(new Headers(init?.headers).get('Idempotency-Key'));
        return apiFor('next').fetch(path, init);
      },
    });
    expect(next.restored).toBe(1);
    expect(received).toEqual([key]);
    expect(storedWrites()).toHaveLength(0);
    next.close();
    await openTab('again');
    expect(sent.map((request) => request.tab)).toEqual(['next']);
  });

  it('drops the old snapshot even when another tab saved under this release before restore', async () => {
    const a = await openTab('a', OWNER, 'previous');
    const accounts = [{ id: ACCOUNT_ID, name: 'Previous' }];
    a.qc.setQueryData(ACCOUNTS_KEY, accounts);
    void write(a.qc, EDIT_BALANCE_KEY, correction('150'));
    await settle();
    expect(stored()?.clientState.mutations[0]?.state.context).toEqual({ accounts });
    const b = await openTab('b');
    expect(b.restored).toBe(0);
    b.qc.setQueryData(ACCOUNTS_KEY, []);
    await vi.advanceTimersByTimeAsync(1000);
    const merged = stored()!;
    expect(merged.buster).toBe(__APP_VERSION__);
    expect(merged.clientState.mutations).toHaveLength(1);
    expect(merged.clientState.mutations[0]!.state.context).toBeUndefined();
    // Leave the takeover to the next start. A visible b now recovers
    // the write as soon as a closes, even without a connection.
    b.close();
    a.close();

    // Older clients could already have stamped a stale snapshot with the new
    // buster. A closed tab's write must lose it at takeover as well.
    merged.clientState.mutations[0]!.state.context = { accounts };
    idb.data.set(STORAGE_KEY, JSON.stringify(merged));
    const next = await openTab('next');
    expect(next.restored).toBe(1);
    expect(next.qc.getMutationCache().getAll()[0]?.state.context).toBeUndefined();
    expect(stored()?.clientState.mutations[0]?.state.context).toBeUndefined();
  });

  it('leaves the writes of a tab that is still open to it, and sends each once', async () => {
    const a = await openTab('a');
    void write(a.qc, RECORD_BALANCE_KEY, balance('120', '0f8d3c1e-5b7a-4c2d-9e6f-1a2b3c4d5e6f'));
    await settle();

    const b = await openTab('b');
    expect(parkedIn(b.qc)).toEqual([]);

    await goOnline();
    expect(sent).toEqual([
      {
        tab: 'a',
        method: 'POST',
        path: `/accounts/${ACCOUNT_ID}/balances`,
        body: expect.anything(),
      },
    ]);
  });

  it('sends the corrections two tabs made to one entry in the order they were made', async () => {
    // B opens first, so on its own it would be the first to hear the network come back.
    const b = await openTab('b');
    const a = await openTab('a');
    void write(a.qc, EDIT_BALANCE_KEY, correction('150'));
    await settle();
    await vi.advanceTimersByTimeAsync(10);
    void write(b.qc, EDIT_BALANCE_KEY, correction('160'));
    await settle();

    await goOnline();

    expect(sent.map(({ method, path, body }) => [method, path, body])).toEqual([
      ['PATCH', `/balances/${ENTRY_ID}`, { amount: '150' }],
      ['PATCH', `/balances/${ENTRY_ID}`, { amount: '160' }],
    ]);
  });

  it('names what another tab had written before it, and not what came after (ADR 0008)', async () => {
    const [FIRST, SECOND, THIRD] = [1, 2, 3].map((n) => `0f8d3c1e-5b7a-4c2d-9e6f-00000000000${n}`);
    const a = await openTab('a');
    const b = await openTab('b');
    const press = async (tab: Tab, key: MutationKey, vars: object) => {
      void write(tab.qc, key, vars);
      await settle();
      // Longer than the second within which a tab saves what changed.
      await vi.advanceTimersByTimeAsync(1500);
      await settle();
    };
    const moves = { [ACCOUNT_ID]: '120' };
    await press(a, UPDATE_INFLOW_KEY, { ...receiptCorrection('120'), id: INFLOW_ID, moves });
    await press(a, RECORD_BALANCE_KEY, balance('120', FIRST!));
    await press(b, RECORD_BALANCE_KEY, balance('130', SECOND!));
    await press(a, RECORD_BALANCE_KEY, balance('140', THIRD!));

    await goOnline();
    const said = sent.map(({ tab, body }) => {
      const { amount, written } = body as { amount: string; written?: Written };
      return [tab, amount, written?.after, written?.edits];
    });
    const edits = [{ id: INFLOW_ID, moves }];
    expect(said).toEqual([
      ['a', '120', undefined, undefined],
      ['a', '120', undefined, edits],
      ['b', '130', [FIRST], edits],
      ['a', '140', expect.arrayContaining([FIRST, SECOND]), edits],
    ]);
  });

  describe('of a write another person has made in another tab', () => {
    const [THEIRS, MINE, NEXT] = [1, 2, 3].map(
      (n) => `0f8d3c1e-5b7a-4c2d-9e6f-00000000000${n}`,
    ) as [string, string, string];
    const press = async (tab: Tab, amount: string, key: string, owner?: string) => {
      void write(tab.qc, RECORD_BALANCE_KEY, balance(amount, key, owner));
      await settle();
      await vi.advanceTimersByTimeAsync(1500);
      await settle();
    };
    const named = () =>
      sent.map(({ body }) => {
        const { amount, written } = body as { amount: string; written?: Written };
        return [amount, written?.after];
      });

    it('says nothing', async () => {
      const mine = await openTab('mine');
      const theirs = await openTab('theirs', SOMEONE_ELSE);
      await press(theirs, '110', THEIRS, SOMEONE_ELSE);
      expect(storedWrites()).toHaveLength(1);
      await press(mine, '120', MINE);
      await goOnline();
      expect(named()).toEqual(
        expect.arrayContaining([
          ['110', undefined],
          ['120', undefined],
        ]),
      );
    });

    it.each([
      ['signs in after them', SOMEONE_ELSE],
      ['has signed out and in again', null],
    ])('is forgotten with them, when somebody %s', async (_what, next) => {
      const tab = await openTab('tab');
      const other = await openTab('other');
      await press(other, '110', THEIRS);
      /* It is of the same person, and named. */
      await press(tab, '120', MINE);
      await tab.becomes(next);
      if (next === null) await tab.becomes(OWNER);
      other.close();
      idb.data.clear();
      await press(tab, '130', NEXT, next ?? OWNER);
      await goOnline();
      expect(named()).toEqual([['130', undefined]]);
    });
  });

  it.each([
    [
      'a correction and a newer one',
      EDIT_BALANCE_KEY,
      correction('150'),
      EDIT_BALANCE_KEY,
      correction('160'),
    ],
    [
      'a receipt and its correction',
      CREATE_INFLOW_KEY,
      receipt('100'),
      UPDATE_INFLOW_KEY,
      receiptCorrection('120'),
    ],
  ] as const)(
    'sends %s in their order after a restart, though the clock was put back',
    async (_, first, firstVars, second, secondVars) => {
      const before = await openTab('a');
      void write(before.qc, first, firstVars);
      await settle();
      before.close();
      /* It was made by a clock an hour ahead, and nothing but the device remembers that. */
      const kept = stored()!;
      kept.clientState.mutations[0]!.state.submittedAt += 3_600_000;
      idb.data.set(STORAGE_KEY, JSON.stringify(kept));

      const after = await openTab('b');
      expect(after.restored).toBe(1);
      void write(after.qc, second, secondVars);
      await settle();
      expect(storedWrites()).toEqual([firstVars, secondVars]);

      await goOnline();
      expect(sent.map(({ body }) => (body as { amount: string }).amount)).toEqual(
        first === EDIT_BALANCE_KEY ? ['150', '160'] : ['100', '120'],
      );
    },
  );

  it('sends a correction and a deletion of one entry from two tabs in the order they were made', async () => {
    const b = await openTab('b');
    const a = await openTab('a');
    void write(a.qc, EDIT_BALANCE_KEY, correction('150'));
    await settle();
    await vi.advanceTimersByTimeAsync(10);
    const deletion: DeleteBalanceVars = {
      ownerId: OWNER,
      accountId: ACCOUNT_ID,
      entryId: ENTRY_ID,
    };
    void write(b.qc, DELETE_BALANCE_KEY, deletion);
    await settle();

    await goOnline();

    expect(sent.map(({ tab, method, path }) => [tab, method, path])).toEqual([
      ['a', 'PATCH', `/balances/${ENTRY_ID}`],
      ['b', 'DELETE', `/balances/${ENTRY_ID}`],
    ]);
  });

  it('sends the older correction a tab in the background parked before the newer one of the tab in view', async () => {
    const a = await openTab('a');
    const b = await openTab('b');
    void write(a.qc, EDIT_BALANCE_KEY, correction('150'));
    await settle();
    await vi.advanceTimersByTimeAsync(10);
    a.hide();
    void write(b.qc, EDIT_BALANCE_KEY, correction('160'));
    await settle();

    await goOnline();

    expect(sent).toEqual([
      { tab: 'b', method: 'PATCH', path: `/balances/${ENTRY_ID}`, body: { amount: '150' } },
      { tab: 'b', method: 'PATCH', path: `/balances/${ENTRY_ID}`, body: { amount: '160' } },
    ]);
  });

  it('does not let the tab in the background bring back a write the tab in view sent for it', async () => {
    const a = await openTab('a');
    await openTab('b');
    void write(a.qc, EDIT_BALANCE_KEY, correction('150'));
    await settle();
    a.hide();
    // Nothing tells A that B took its write: when A looks again, B has sent it.
    channel.missesWord('a');
    await goOnline();
    expect(sent.map(({ tab }) => tab)).toEqual(['b']);

    // The tab in the background saves again, and is then looked at again.
    a.qc.setQueryData(['accounts'], []);
    await vi.advanceTimersByTimeAsync(1000);
    a.show();
    await settle();

    expect(storedWrites()).toEqual([]);
    expect(parkedIn(a.qc)).toEqual([]);
    expect(sent).toHaveLength(1);
  });

  it('sends the correction of a receipt another tab created by the id the server gave the receipt', async () => {
    const a = await openTab('a');
    await openTab('b');
    void write(a.qc, CREATE_INFLOW_KEY, receipt('900'));
    await settle();
    void write(a.qc, UPDATE_INFLOW_KEY, receiptCorrection('950'));
    await settle();
    // Back online, A sends the receipt, and the person switches to B before the server answers.
    const answer = holdAnswers();
    await goOnline();
    a.hide();
    answer();
    await settle();

    expect(sent.map(({ tab, method, path, body }) => [tab, method, path, body])).toEqual([
      ['a', 'POST', '/inflows', expect.objectContaining({ amount: '900' })],
      ['b', 'PATCH', `/inflows/${INFLOW_ID}`, { amount: '950' }],
    ]);
  });

  it('sends a write parked in a tab that was closed from a tab still open, without a restart', async () => {
    await openTab('b');
    const a = await openTab('a');
    void write(a.qc, RECORD_BALANCE_KEY, balance('120', '0f8d3c1e-5b7a-4c2d-9e6f-1a2b3c4d5e6f'));
    await settle();
    a.close();

    await goOnline();

    expect(sent).toEqual([
      {
        tab: 'b',
        method: 'POST',
        path: `/accounts/${ACCOUNT_ID}/balances`,
        body: expect.anything(),
      },
    ]);
    expect(storedWrites()).toEqual([]);
  });

  it("sends a closed tab's older correction before the newer one of the tab still open", async () => {
    const b = await openTab('b');
    const a = await openTab('a');
    void write(a.qc, EDIT_BALANCE_KEY, correction('150'));
    await settle();
    await vi.advanceTimersByTimeAsync(10);
    void write(b.qc, EDIT_BALANCE_KEY, correction('160'));
    await settle();
    a.close();

    await goOnline();

    expect(sent.map(({ tab, body }) => [tab, body])).toEqual([
      ['b', { amount: '150' }],
      ['b', { amount: '160' }],
    ]);
  });

  it('gives the writes of a closed tab to only one of two tabs that open at once', async () => {
    const before = await openTab('before');
    void write(
      before.qc,
      RECORD_BALANCE_KEY,
      balance('120', '0f8d3c1e-5b7a-4c2d-9e6f-1a2b3c4d5e6f'),
    );
    await settle();
    before.close();

    const [b, c] = await Promise.all([openTab('b'), openTab('c')]);
    expect(b.restored + c.restored).toBe(1);
    expect([...parkedIn(b.qc), ...parkedIn(c.qc)]).toHaveLength(1);

    await goOnline();
    expect(sent).toHaveLength(1);
  });

  it("does not take a closed tab's write of another person, nor drop its own for it", async () => {
    const b = await openTab('b');
    // Another person's write brought into B's memory would put their amounts in front of this one.
    const owners: unknown[] = [];
    b.qc.getMutationCache().subscribe((event) => {
      if (event.type === 'added')
        owners.push((event.mutation.state.variables as { ownerId?: unknown } | undefined)?.ownerId);
    });
    void write(b.qc, RECORD_BALANCE_KEY, balance('120', '0f8d3c1e-5b7a-4c2d-9e6f-1a2b3c4d5e6f'));
    await settle();
    // Someone else signs in in another tab; their tab stores their own writes alone.
    const theirs = await openTab('theirs', SOMEONE_ELSE);
    void write(
      theirs.qc,
      RECORD_BALANCE_KEY,
      balance('500', 'c0ffee00-0000-4000-8000-000000000001', SOMEONE_ELSE),
    );
    await settle();
    theirs.close();

    await goOnline();

    expect(sent.map(({ tab, body }) => [tab, body])).toEqual([
      ['b', expect.objectContaining({ amount: '120' })],
    ]);
    expect(owners).not.toContain(SOMEONE_ELSE);
  });

  it('leaves to a tab in the background a write its open form still waits for', async () => {
    const a = await openTab('a');
    const b = await openTab('b');
    await goOnline();
    // A correction in A goes out and the answer is slow; the next one waits behind it, its form open.
    const answer = holdAnswers();
    void write(a.qc, EDIT_BALANCE_KEY, correction('150'));
    await settle();
    void write(a.qc, EDIT_BALANCE_KEY, correction('155'));
    await settle();
    // The person switches to B and saves there too.
    a.hide();
    await vi.advanceTimersByTimeAsync(10);
    void write(b.qc, EDIT_BALANCE_KEY, correction('160'));
    await settle();
    answer();
    await settle();

    expect(sent.map(({ tab, body }) => [tab, body])).toEqual([['a', { amount: '150' }]]);

    a.show();
    await settle();

    expect(sent.map(({ tab, body }) => [tab, body])).toEqual([
      ['a', { amount: '150' }],
      ['a', { amount: '155' }],
      ['b', { amount: '160' }],
    ]);
  });
});

const journalWrites = [
  ['POST', RECORD_BALANCE_KEY, balance('120', RECEIPT_KEY)],
  ['PATCH', EDIT_BALANCE_KEY, correction('150')],
  ['DELETE', DELETE_BALANCE_KEY, { ownerId: OWNER, accountId: ACCOUNT_ID, entryId: ENTRY_ID }],
] as const;
const refusal = () => json({ code: 'not_newest', message: 'A newer entry exists' }, 409);

it('restores and retries a refused note-only PATCH without inventing an amount', async () => {
  const input = { note: 'Updated note' };
  const a = await openTab('a', OWNER, 'previous', {
    fetch: async (path, init) => {
      await apiFor('a').fetch(path, init);
      return refusal();
    },
  });
  void write(a.qc, EDIT_BALANCE_KEY, {
    ownerId: OWNER,
    accountId: ACCOUNT_ID,
    entryId: ENTRY_ID,
    input,
  } satisfies EditBalanceVars);
  await settle();
  await goOnline();
  expect(unsavedWrites(a.qc)).toHaveLength(1);
  a.close();

  const b = await openTab('b');
  const [card] = unsavedWrites(b.qc);
  expect(
    describeUnsaved(card!, {
      accounts: { list: [{ id: ACCOUNT_ID, name: 'Test', currency: 'EUR' }], gone: () => false },
      sources: { list: [], gone: () => false },
    }),
  ).toMatchObject({ kind: 'balance-edit', subject: 'Test', amount: null, canRetry: true });
  const retry = retryUnsaved(b.qc, card!.id);
  await settle();
  expect(await retry).toBe('sent');
  expect(unsavedWrites(b.qc)).toHaveLength(0);
  b.close();

  const c = await openTab('c');
  expect(unsavedWrites(c.qc)).toHaveLength(0);
  expect(c.restored).toBe(0);
  expect(sent.map(({ tab, method, body }) => [tab, method, body])).toEqual([
    ['a', 'PATCH', input],
    ['b', 'PATCH', input],
  ]);
});

for (const [method, key, variables] of journalWrites) {
  describe(`a parked ${method} across releases`, () => {
    it.each([false, true])(
      'commits the answer before the screen refetches (refused: %s)',
      async (refused) => {
        let answered = false;
        const a = await openTab('a', OWNER, 'previous', {
          fetch: async (path, init) => {
            const result = refused ? refusal() : await apiFor('a').fetch(path, init);
            answered = true;
            return result;
          },
        });
        void write(a.qc, key, variables);
        await settle();
        expect(storedWrites()).toHaveLength(1);
        let beforeRead: { queued: number; unsaved: number } | undefined;
        const observer = new QueryObserver(a.qc, {
          queryKey: ACCOUNTS_KEY,
          queryFn: async () => {
            if (!answered) return [];
            const snapshot = stored()!.clientState;
            const list = snapshot.queries.find((q) => q.queryKey[1] === 'unsaved')?.state.data;
            beforeRead = {
              queued: snapshot.mutations.length,
              unsaved: Array.isArray(list) ? list.length : 0,
            };
            return new Promise<never>(() => {});
          },
        });
        const stop = observer.subscribe(() => {});
        await settle();
        await goOnline();
        expect(beforeRead).toEqual({ queued: 0, unsaved: refused ? 1 : 0 });
        stop();
        a.close();
        const b = await openTab('b');
        expect(b.restored).toBe(0);
        expect(sent.filter((request) => request.tab === 'b')).toHaveLength(0);
        expect(unsavedWrites(b.qc)).toHaveLength(refused ? 1 : 0);
      },
    );

    it.each([false, true])(
      'remembers the original refusal through an interrupted retry (refused again: %s)',
      async (refused) => {
        let attempts = 0;
        const a = await openTab('a', OWNER, 'previous', {
          fetch: async () => (++attempts === 1 ? refusal() : new Promise<Response>(() => {})),
        });
        void write(a.qc, key, variables);
        await settle();
        await goOnline();
        const [original] = unsavedWrites(a.qc);
        expect(original).toBeDefined();
        await vi.advanceTimersByTimeAsync(10);
        void retryUnsaved(a.qc, original!.id);
        await settle();
        expect(attempts).toBe(2);
        expect(storedWrites()).toHaveLength(1);
        a.close();

        const b = await openTab(
          'b',
          OWNER,
          __APP_VERSION__,
          refused ? { fetch: async () => refusal() } : apiFor('b'),
        );
        expect(b.restored).toBe(1);
        expect(storedWrites()).toHaveLength(0);
        expect(unsavedWrites(b.qc).map((w) => w.id)).toEqual(refused ? [original!.id] : []);
        b.close();
        const c = await openTab('c');
        expect(c.restored).toBe(0);
        expect(unsavedWrites(c.qc).map((w) => w.id)).toEqual(refused ? [original!.id] : []);
      },
    );
  });
}

// Enumerate the legal orders around one retry. B can have missed the first
// refusal or restored it. Either A sends or B takes over. The other window
// saves its stale view before the reply, after it, or after the sender closes.
const orders = [false, true].flatMap((restored) =>
  [false, true].flatMap((takeover) =>
    [false, true].flatMap((refused) =>
      ['during', 'after', 'after close'].map((hide) => ({ restored, takeover, refused, hide })),
    ),
  ),
);

for (const [method, key, variables] of journalWrites) {
  describe(`${method} retry across two windows`, () => {
    const refuseOnce = async () => {
      const a = await openTab('a', OWNER, 'previous', { fetch: async () => refusal() });
      void write(a.qc, key, variables);
      await settle();
      await goOnline();
      const [card] = unsavedWrites(a.qc);
      expect(card).toBeDefined();
      return { a, card: card! };
    };

    const diskCards = () =>
      (stored()?.clientState.queries.find((q) => q.queryKey[1] === 'unsaved')?.state.data ??
        []) as UnsavedWrite[];

    it.each([false, true])(
      'saves a stale list before hearing about a retry (refused twice: %s)',
      async (refused) => {
        const { a, card } = await refuseOnce();
        const b = await openTab(
          'b',
          OWNER,
          __APP_VERSION__,
          refused ? { fetch: async () => refusal() } : apiFor('b'),
        );
        channel.missesWord('a');
        let previous: string | undefined;
        for (let attempt = 0; attempt < (refused ? 2 : 1); attempt++) {
          const result = retryUnsaved(b.qc, card.id).catch(() => 'refused');
          await settle();
          expect(await result).toBe(refused ? 'refused' : 'sent');
          if (refused) {
            expect(diskCards()[0]?.refusedAt).toBe(card.refusedAt);
            expect(diskCards()[0]?.revision).not.toBe(previous);
            previous = diskCards()[0]?.revision;
          }
          expect(storedWrites()).toHaveLength(0);
          expect(diskCards()).toHaveLength(refused ? 1 : 0);
        }
        const revision = diskCards()[0]?.revision;
        expect(unsavedWrites(a.qc)[0]).toEqual(card);
        // No visibility change: the write must be safe before any sync.
        a.qc.setQueryData(['probe'], true);
        await vi.advanceTimersByTimeAsync(1100);
        expect(stored()?.clientState.queries.some((q) => q.queryKey[0] === 'probe')).toBe(true);
        expect(diskCards()).toHaveLength(refused ? 1 : 0);
        if (refused) {
          expect(diskCards()[0]?.revision).toBe(revision);
          dismissUnsaved(a.qc, card.id);
          await settle();
          expect(diskCards()[0]?.revision).toBe(revision);
        }
        a.close();
        b.close();
        const next = await openTab('fresh');
        expect(unsavedWrites(next.qc)).toHaveLength(refused ? 1 : 0);
        expect(unsavedWrites(next.qc)[0]?.revision).toBe(revision);
      },
    );

    // First count all writes on a normal run. Repeat with a single abort at
    // each commit boundary, including the takeover on an offline cold start.
    it.each([
      { offline: false, refused: false },
      { offline: false, refused: true },
      { offline: true, refused: false },
      { offline: true, refused: true },
    ])(
      'survives one aborted transaction at each step (offline=$offline refused=$refused)',
      async ({ offline, refused }) => {
        const { a, card } = await refuseOnce();
        a.close();
        const original = idb.data.get(STORAGE_KEY)!;
        const run = async (abortAt: number) => {
          idb.data.set(STORAGE_KEY, original);
          sent = [];
          let refusals = 0;
          const start = (name: string) =>
            openTab(
              name + abortAt,
              OWNER,
              __APP_VERSION__,
              refused
                ? {
                    fetch: async () => {
                      refusals++;
                      return refusal();
                    },
                  }
                : apiFor(name),
            );
          const b = await start('b');
          if (offline) {
            network.online = false;
            onlineManager.setOnline(false);
            await settle();
          }
          const set = idb.data.set.bind(idb.data);
          let index = 0;
          let aborted = false;
          const spy = vi.spyOn(idb.data, 'set').mockImplementation((k, v) => {
            if (++index === abortAt) {
              aborted = true;
              throw new DOMException('Aborted', 'AbortError');
            }
            return set(k, v);
          });
          try {
            let outcome: string | undefined;
            void retryUnsaved(b.qc, card.id).then(
              (value) => {
                outcome = value;
              },
              () => {
                outcome = 'refused';
              },
            );
            await settle();
            await vi.advanceTimersByTimeAsync(1200);
            b.hide();
            await settle();
            b.show();
            await settle();
            if (outcome === 'sent') expect(sent).toHaveLength(1);
            expect(diskCards().length + storedWrites().length + sent.length).toBe(1);
            b.close();
            const c = await start('c');
            await goOnline();
            await settle();
            expect(unsavedWrites(c.qc).length + parkedIn(c.qc).length + sent.length).toBe(1);
            expect(diskCards().length + storedWrites().length + sent.length).toBe(1);
            expect(refusals + sent.length).toBe(1);
            if (refused) expect(unsavedWrites(c.qc)[0]?.revision).toBeDefined();
            c.close();
            expect(aborted).toBe(abortAt > 0);
            return index;
          } finally {
            spy.mockRestore();
          }
        };
        const steps = await run(0);
        expect(steps).toBeGreaterThan(1);
        for (let step = 1; step <= steps; step++) {
          await run(step);
        }
      },
    );

    it.each(orders)(
      'restored=$restored takeover=$takeover refused=$refused hide=$hide',
      async ({ restored, takeover, refused, hide }) => {
        const attempts: string[] = [];
        const release = holdAnswers();
        const api = (name: string): ApiClient => ({
          fetch: async (path, init) => {
            attempts.push(name);
            if (attempts.length === 1) return refusal();
            await answering;
            return refused ? refusal() : apiFor(name).fetch(path, init);
          },
        });
        const startB = () => openTab('b', OWNER, __APP_VERSION__, api('b'));
        const early = restored ? undefined : await startB();
        const a = await openTab('a', OWNER, 'previous', api('a'));
        void write(a.qc, key, variables);
        await settle();
        await goOnline();
        const [original] = unsavedWrites(a.qc);
        expect(original).toBeDefined();
        const b = early ?? (await startB());
        expect(unsavedWrites(b.qc)).toHaveLength(restored ? 1 : 0);

        const state = (): [number, number] => {
          const snapshot = stored()!.clientState;
          const cards = snapshot.queries.find((q) => q.queryKey[1] === 'unsaved')?.state.data;
          return [snapshot.mutations.length, Array.isArray(cards) ? cards.length : 0];
        };
        expect(state()).toEqual([0, 1]);
        const histories: [number, number][] = [];
        const set = idb.data.set.bind(idb.data);
        const spy = vi.spyOn(idb.data, 'set').mockImplementation((k, v) => {
          set(k, v);
          histories.push(state());
          return idb.data;
        });
        try {
          network.online = false;
          onlineManager.setOnline(false);
          await vi.advanceTimersByTimeAsync(10);
          const retry = retryUnsaved(a.qc, original!.id);
          await settle();
          expect(await retry).toBe('parked');
          expect(state()).toEqual([1, 0]);
          const [sender, stale] = takeover ? [b, a] : [a, b];
          stale.hide();
          await settle();
          await goOnline();
          expect(attempts).toEqual(['a', sender.name]);
          expect(state()).toEqual([1, 0]);
          const saveStale = async () => {
            stale.show();
            await settle();
            stale.hide();
            await settle();
          };
          if (hide === 'during') await saveStale();
          expect(histories.every(([q, n]) => q + n === 1)).toBe(true);
          release();
          await settle();
          const final = [0, refused ? 1 : 0];
          expect(state()).toEqual(final);
          if (hide === 'after') await saveStale();
          sender.close();
          if (hide === 'after close') await saveStale();
          stale.close();
          expect(state()).toEqual(final);
          const next = await openTab('next');
          expect(next.restored).toBe(0);
          expect(unsavedWrites(next.qc).map((w) => w.id)).toEqual(refused ? [original!.id] : []);
          if (refused)
            expect(unsavedWrites(next.qc)[0]?.refusedAt).toBeGreaterThan(original!.refusedAt);
          expect(attempts).toHaveLength(2);
          // No transaction duplicates a copy or drops it before the final
          // accepted state. No later transaction can undo acceptance.
          let accepted = false;
          for (const [queued, cards] of histories) {
            const count = queued + cards;
            if (!refused && count === 0) accepted = true;
            expect(count).toBe(accepted ? 0 : 1);
          }
        } finally {
          release();
          spy.mockRestore();
        }
      },
    );
  });
}

it('retires a restored card on return after missing word of a successful retry', async () => {
  let first = true;
  const a = await openTab('a', OWNER, __APP_VERSION__, {
    fetch: async (path, init) => {
      if (!first) return apiFor('a').fetch(path, init);
      first = false;
      return refusal();
    },
  });
  void write(a.qc, EDIT_BALANCE_KEY, correction('1'));
  await settle();
  await goOnline();
  const b = await openTab('b');
  const [card] = unsavedWrites(b.qc);
  expect(card).toBeDefined();
  b.hide();
  channel.missesWord('b');
  await settle();
  await vi.advanceTimersByTimeAsync(10);
  const retry = retryUnsaved(a.qc, card!.id);
  await settle();
  expect(await retry).toBe('sent');
  expect(unsavedWrites(b.qc)).toHaveLength(1);
  a.close();
  b.show();
  await settle();
  expect(unsavedWrites(b.qc)).toHaveLength(0);
});

it.each([false, true])(
  'cannot retry an obsolete card even before hearing from the other tab (refused: %s)',
  async (refused) => {
    let attempts = 0;
    const a = await openTab('a', OWNER, __APP_VERSION__, {
      fetch: async (path, init) => {
        if (++attempts === 1 || refused) return refusal();
        return apiFor('a').fetch(path, init);
      },
    });
    void write(a.qc, EDIT_BALANCE_KEY, correction('1'));
    await settle();
    await goOnline();
    const b = await openTab('b');
    const [card] = unsavedWrites(b.qc);
    channel.missesWord('b');
    await vi.advanceTimersByTimeAsync(10);
    const retry = retryUnsaved(a.qc, card!.id).catch(() => 'refused');
    await settle();
    expect(await retry).toBe(refused ? 'refused' : 'sent');
    expect(unsavedWrites(b.qc)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(10);
    let done = false;
    void retryUnsaved(b.qc, card!.id).then(() => {
      done = true;
    });
    await settle();
    expect(sent.filter((request) => request.tab === 'b')).toHaveLength(0);
    expect(done).toBe(true);
    expect(storedWrites()).toHaveLength(0);
    a.close();
    b.close();
    const c = await openTab('c');
    expect(unsavedWrites(c.qc)).toHaveLength(refused ? 1 : 0);
  },
);

it('keeps the same retry when the optimistic snapshot finishes on a later clock tick', async () => {
  const a = await openTab('a', OWNER, __APP_VERSION__, { fetch: async () => refusal() });
  void write(a.qc, EDIT_BALANCE_KEY, correction('1'));
  await settle();
  await goOnline();
  const [card] = unsavedWrites(a.qc);
  network.online = false;
  onlineManager.setOnline(false);
  await vi.advanceTimersByTimeAsync(10);
  // TanStack dispatches pending twice when onMutate returns context. Real
  // IndexedDB can commit the first snapshot before that second dispatch.
  const defaults = a.qc.getMutationDefaults(EDIT_BALANCE_KEY);
  a.qc.setMutationDefaults(EDIT_BALANCE_KEY, {
    ...defaults,
    onMutate: async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      return {};
    },
  });
  const result = retryUnsaved(a.qc, card!.id);
  await settle();
  const first = stored()!.clientState.mutations[0]!.state.submittedAt;
  await vi.advanceTimersByTimeAsync(10);
  await settle();
  expect(await result).toBe('parked');
  expect(storedWrites()).toHaveLength(1);
  expect(stored()!.clientState.mutations[0]!.state.submittedAt).toBeGreaterThan(first);
  a.close();
  const b = await openTab('b');
  expect(b.restored).toBe(1);
  await goOnline();
  expect(sent).toHaveLength(1);
});

describe('TanStack restoration cannot erase the device queue', () => {
  const fail = (): never => {
    throw new DOMException('Aborted', 'AbortError');
  };

  async function leaveBoth() {
    const source = await openTab('source', OWNER, 'previous', { fetch: async () => refusal() });
    void write(source.qc, EDIT_BALANCE_KEY, correction('1'));
    await settle();
    await goOnline();
    expect(unsavedWrites(source.qc)).toHaveLength(1);
    network.online = false;
    onlineManager.setOnline(false);
    void write(source.qc, RECORD_BALANCE_KEY, balance('2', RECEIPT_KEY));
    await settle();
    expect(storedWrites()).toHaveLength(1);
    source.close();
  }

  it.each(['lock list', 'claim read', 'commit'])(
    'retires the client even if the %s never answers, and ignores a late answer',
    async (step) => {
      await leaveBoth();
      const tab = new ThisTab(
        locks.forTab('starting'),
        { isShown: () => true, subscribe: () => () => {} },
        channel.forTab('starting'),
      );
      const device = createPersister(tab);
      const client = new QueryClient();
      const options = persistOptions(client, device);
      const remove = vi.spyOn(options.persister, 'removeClient');
      const late = Promise.withResolvers<void>();
      const transact = idb.transaction;
      let calls = 0;
      vi.spyOn(idb, 'transaction').mockImplementation(async (run) => {
        if (++calls !== 2) return transact(run);
        if (step === 'claim read') await late.promise;
        const result = await transact(run);
        if (step === 'commit') await late.promise;
        return result;
      });
      if (step === 'lock list')
        vi.spyOn(tab, 'around').mockImplementationOnce(async () => {
          await late.promise;
          return { open: new Set(), shown: new Set() };
        });
      const [stop, ready] = persistQueryClient(options);
      const done = vi.fn();
      void ready.then(done);
      try {
        await vi.advanceTimersByTimeAsync(60_000);
        expect(done).toHaveBeenCalledOnce();
        expect(remove).not.toHaveBeenCalled();
        expect(device.shared.lastSaveSucceeded()).toBe(false);
        expect(storedWrites()).toHaveLength(1);
        tab.close();
        const peer = await openTab('peer');
        await goOnline();
        expect(sent.map((request) => request.tab)).toEqual(['peer']);
        expect(unsavedWrites(peer.qc)).toHaveLength(1);
        const before = idb.data.get(STORAGE_KEY);
        late.resolve();
        await settle();
        claimCache(client, OWNER);
        await device.flush();
        expect(device.shared.lastSaveSucceeded()).toBe(false);
        expect(parkedIn(client)).toHaveLength(0);
        expect(idb.data.get(STORAGE_KEY) === before).toBe(true);
        expect(sent).toHaveLength(1);
      } finally {
        late.resolve();
        stop();
        tab.close();
        vi.restoreAllMocks();
        client.clear();
      }
    },
  );

  it.each([
    'read without locks',
    'lock list',
    'read before claim',
    'claim transaction',
    'both reads',
    'release conversion',
    'hydration',
  ])('survives failure during %s and a clean start sends once', async (step) => {
    await leaveBoth();
    const before = idb.data.get(STORAGE_KEY);
    const tab = new ThisTab(
      locks.forTab('broken'),
      { isShown: () => true, subscribe: () => () => {} },
      channel.forTab('broken'),
    );
    const client = new QueryClient();
    const device = createPersister(step === 'read without locks' ? undefined : tab);
    const options = persistOptions(client, device);
    const deletion = vi.spyOn(idb.data, 'delete');
    const read = vi.spyOn(idb.data, 'get');
    const commit = vi.spyOn(idb.data, 'set');
    if (step === 'read without locks' || step === 'read before claim')
      read.mockImplementationOnce(fail);
    if (step === 'lock list') vi.spyOn(tab, 'around').mockImplementationOnce(fail);
    if (step === 'claim transaction') commit.mockImplementationOnce(fail);
    if (step === 'both reads') read.mockImplementationOnce(fail).mockImplementationOnce(fail);
    if (step === 'release conversion') {
      vi.spyOn(device.shared.persister, 'restoreClient').mockResolvedValue({
        timestamp: 1,
        buster: 'previous',
        get clientState(): PersistedClient['clientState'] {
          return fail();
        },
      });
    }
    if (step === 'hydration')
      vi.spyOn(client.getMutationCache(), 'build').mockImplementationOnce(fail);
    const [stop, ready] = persistQueryClient(options);
    try {
      // Hydration runs inside TanStack, after restoreClient has returned.
      if (step === 'hydration') await expect(ready).rejects.toThrow('Aborted');
      else await expect(ready).resolves.toBeUndefined();
      expect(deletion).not.toHaveBeenCalled();
      if (step === 'both reads' || step === 'release conversion') {
        if (step === 'both reads') expect(read.mock.calls.length).toBeGreaterThanOrEqual(2);
        claimCache(client, OWNER);
        await device.flush();
        expect(commit).not.toHaveBeenCalled();
        expect(device.shared.lastSaveSucceeded()).toBe(false);
      } else if (step !== 'hydration') {
        expect(unsavedWrites(client)).toHaveLength(1);
        expect(parkedIn(client)).toHaveLength(step === 'read without locks' ? 1 : 0);
      }
    } finally {
      stop();
      tab.close();
      locks.close('broken');
      client.clear();
      vi.restoreAllMocks();
    }
    if (step !== 'hydration') expect(idb.data.get(STORAGE_KEY) === before).toBe(true);
    const fresh = await openTab('fresh');
    expect(fresh.restored).toBe(1);
    expect(unsavedWrites(fresh.qc)).toHaveLength(1);
    await goOnline();
    expect(sent.map((request) => request.method)).toEqual(['POST']);
    expect(storedWrites()).toHaveLength(0);
    fresh.close();
    const again = await openTab('again');
    expect(again.restored).toBe(0);
    expect(unsavedWrites(again.qc)).toHaveLength(1);
    expect(sent).toHaveLength(1);
  });
});

it('does not save an empty cache when hidden before the restore and claim', async () => {
  const hidden = new Set<() => void>();
  const tab = new ThisTab(
    locks.forTab('starting'),
    {
      isShown: () => false,
      subscribe: (listener) => {
        hidden.add(listener);
        return () => hidden.delete(listener);
      },
    },
    channel.forTab('starting'),
  );
  const client = new QueryClient();
  const device = createPersister(tab);
  const stop = sendInTurns(client, device, tab, () => OWNER);
  try {
    for (const listener of hidden) listener();
    await settle();
    expect(idb.data.has(STORAGE_KEY)).toBe(false);
  } finally {
    stop();
    tab.close();
    locks.close('starting');
  }
});

it.each(['none', 'visible', 'online', 'still stuck'])(
  'releases the queue lock and honours a signal during a stalled lookup (%s)',
  async (signal) => {
    const a = await openTab('a');
    void write(a.qc, RECORD_BALANCE_KEY, balance('2', RECEIPT_KEY));
    await settle();
    const late = Promise.withResolvers<Awaited<ReturnType<ThisTab['around']>>>();
    const around = vi.spyOn(ThisTab.prototype, 'around').mockReturnValueOnce(late.promise);
    const holdingQueue = async () =>
      (await locks.forTab('observer').query()).held?.some((lock) =>
        lock.name?.startsWith('magermoney:queue:'),
      );
    try {
      await goOnline();
      expect(await holdingQueue()).toBe(true);
      await vi.advanceTimersByTimeAsync(2000);
      if (signal === 'still stuck') around.mockReturnValueOnce(late.promise);
      if (signal === 'online') {
        network.online = false;
        onlineManager.setOnline(false);
        await settle();
        await goOnline();
      } else if (signal !== 'none') {
        a.hide();
        await settle();
        a.show();
        await settle();
      }
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await holdingQueue()).toBe(false);
      expect(around).toHaveBeenCalledTimes(signal === 'none' ? 1 : 2);
      if (signal === 'online' || signal === 'visible') {
        expect(sent.map((request) => request.tab)).toEqual(['a']);
        expect(storedWrites()).toHaveLength(0);
      } else {
        expect(sent).toHaveLength(0);
        a.hide();
        await settle();
        const peer = await openTab('peer');
        await settle();
        expect(sent.map((request) => request.tab)).toEqual(['peer']);
        peer.close();
      }
      late.resolve({ open: new Set(), shown: new Set() });
      await settle();
      expect(sent).toHaveLength(1);
    } finally {
      around.mockRestore();
    }
  },
);

describe('a tab that slept while someone else had the device', () => {
  const key = '0f8d3c1e-5b7a-4c2d-9e6f-1a2b3c4d5e6f';

  /** Someone else's tab claims the cache, then the person signs in again in a third one. Both close. */
  async function thereAndBack() {
    for (const [name, owner] of [
      ['theirs', SOMEONE_ELSE],
      ['again', OWNER],
    ] as const) {
      await vi.advanceTimersByTimeAsync(1000);
      const tab = await openTab(name, owner);
      tab.hide();
      await settle();
      tab.close();
    }
    expect(storedWrites()).toEqual([]);
  }

  it('asks the person about a write that left the device with the other claim', async () => {
    const asleep = await openTab('asleep');
    void write(asleep.qc, RECORD_BALANCE_KEY, balance('120', key));
    await settle();
    asleep.hide();
    await settle();
    expect(storedWrites()).toHaveLength(1);
    await thereAndBack();

    asleep.show();
    await goOnline();

    // Nobody can tell whether it was sent before the switch: not sent again, and not lost.
    expect(sent).toEqual([]);
    expect(parkedIn(asleep.qc)).toEqual([]);
    expect(unsavedWrites(asleep.qc)).toMatchObject([
      { code: 'owner_changed', variables: balance('120', key) },
    ]);
    asleep.close();
    const next = await openTab('next');
    expect(unsavedWrites(next.qc)).toHaveLength(1);
    void retryUnsaved(next.qc, unsavedWrites(next.qc)[0]!.id);
    await settle();
    expect(sent).toHaveLength(1);
    expect(unsavedWrites(next.qc)).toEqual([]);
  });

  it('keeps a refused write that left the device with the other claim', async () => {
    const asleep = await openTab('asleep');
    const card: UnsavedWrite = {
      id: 'card',
      mutationKey: RECORD_BALANCE_KEY,
      variables: balance('120', key),
      status: 404,
      code: 'NOT_FOUND',
      madeAt: 1,
      refusedAt: 2,
    };
    asleep.qc.setQueryData(UNSAVED_KEY, [card]);
    await settle();
    asleep.hide();
    await thereAndBack();

    asleep.show();
    await settle();

    expect(unsavedWrites(asleep.qc)).toEqual([card]);
  });

  it('still lets go of a write that a tab of the same person took and sent', async () => {
    const asleep = await openTab('asleep');
    void write(asleep.qc, RECORD_BALANCE_KEY, balance('120', key));
    await settle();
    channel.missesWord('asleep');
    asleep.hide();
    await settle();
    const other = await openTab('other');
    await goOnline();
    expect(sent.map(({ tab }) => tab)).toEqual(['other']);
    other.close();

    asleep.show();
    await settle();

    expect(sent).toHaveLength(1);
    expect(parkedIn(asleep.qc)).toEqual([]);
    expect(unsavedWrites(asleep.qc)).toEqual([]);
  });

  it('takes two tabs that each claimed the cache for the same person as one claim', async () => {
    const asleep = await openTab('asleep');
    const other = await openTab('other');
    // The person comes back in both open tabs, a moment apart.
    for (const { qc } of [asleep, other]) {
      claimCache(qc, SOMEONE_ELSE);
      claimCache(qc, OWNER);
      await settle();
      await vi.advanceTimersByTimeAsync(1000);
    }
    void write(asleep.qc, RECORD_BALANCE_KEY, balance('120', key));
    await settle();
    channel.missesWord('asleep');
    asleep.hide();
    await settle();
    await goOnline();
    expect(sent).toHaveLength(1);
    await settle();
    other.qc.setQueryData(ACCOUNTS_KEY, []);
    await settle();

    asleep.show();
    await settle();

    expect(sent).toHaveLength(1);
    expect(parkedIn(asleep.qc)).toEqual([]);
    expect(unsavedWrites(asleep.qc)).toEqual([]);
  });
});
