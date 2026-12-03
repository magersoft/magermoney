import { afterEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import {
  QueryClient,
  dehydrate,
  hydrate,
  onlineManager,
  type DehydratedState,
  type MutationKey,
} from '@tanstack/vue-query';
import { registerOfflineWrites } from '../src/app/offline-writes.js';
import { defaultQueryOptions, replayOfflineMutations } from '../src/app/query.js';
import { ApiError, type ApiClient } from '../src/shared/api/client.js';
import { PARKED_OFFLINE } from '../src/shared/api/offline-write.js';
import { SessionMutationCache } from '../src/shared/api/session-hold.js';
import { unsavedWrites } from '../src/shared/api/unsaved-writes.js';
import { RECORD_BALANCE_KEY } from '../src/modules/accounts/offline.js';

/**
 * A session can end without anyone signing out: the refresh token was revoked
 * on another device, or it simply ran out while the phone was in a drawer.
 * The writes made offline before that are still the person's, and the only
 * copy of them. They wait for that person to sign in again, as they wait for
 * a connection, and then go out (ADR 0011).
 */

const OWNER = '99999999-9999-4999-8999-999999999999';
const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ACCOUNT = '33333333-3333-4333-8333-333333333333';
const KEY = '0f8d3c1e-5b7a-4c2d-9e6f-1a2b3c4d5e6f';
const SECOND_KEY = '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

const entryDto = (accountId: string) => ({
  id: '44444444-4444-4444-8444-444444444444',
  accountId,
  amount: '120',
  recordedAt: '2026-09-11T00:00:00.000Z',
  origin: 'manual',
  transferId: null,
  inflowId: null,
  note: null,
});
const balance = { ownerId: OWNER, id: ACCOUNT_ID, input: { amount: '120' }, idempotencyKey: KEY };
const nextBalance = {
  ownerId: OWNER,
  id: OTHER_ACCOUNT,
  input: { amount: '7' },
  idempotencyKey: SECOND_KEY,
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const unauthorized = () => json({ code: 'UNAUTHORIZED', message: 'Sign in required' }, 401);

/** Who is signed in on this device right now, as the session store says it. */
const me = ref<string | null>(OWNER);

interface Sent {
  path: string;
  key: string | null;
}

/**
 * The API as the device reaches it: nothing gets through with no connection;
 * with no session the API turns the request away; otherwise it records the
 * balance. `onRequest` runs first, to change the world under a request.
 */
function server(onRequest: () => void = () => undefined): { api: ApiClient; sent: Sent[] } {
  const sent: Sent[] = [];
  const api: ApiClient = {
    fetch: vi.fn(async (path: string, init?: RequestInit) => {
      if (!onlineManager.isOnline()) throw new TypeError('Failed to fetch');
      onRequest();
      sent.push({ path, key: new Headers(init?.headers).get('idempotency-key') });
      if (me.value === null) return unauthorized();
      return json(entryDto(path.split('/')[2] ?? ''), 201);
    }),
  };
  return { api, sent };
}

const clients: QueryClient[] = [];
/** The client as the composition root builds it: held while nobody is signed in, every write registered, the watch on. */
const appClient = (api: ApiClient) => {
  const qc = new QueryClient({
    defaultOptions: defaultQueryOptions,
    mutationCache: new SessionMutationCache().holdWhileSignedOut(() => me.value !== null),
  });
  qc.mount();
  clients.push(qc);
  registerOfflineWrites(qc, api, () => me.value);
  return qc;
};
const write = (qc: QueryClient, key: MutationKey, vars: unknown) =>
  qc
    .getMutationCache()
    .build(qc, { mutationKey: key })
    .execute(vars)
    .catch(() => undefined);

async function until(done: () => boolean, what: string): Promise<void> {
  // The retryer sleeps its back-off before it decides it cannot go on.
  for (let i = 0; i < 400; i++) {
    if (done()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`Never happened: ${what}`);
}
const statuses = (qc: QueryClient) =>
  qc
    .getMutationCache()
    .getAll()
    .map((m) => m.state.status);
/** Every write either went out for good, failed for good, or stopped to wait. */
const still = (qc: QueryClient) =>
  until(
    () =>
      qc
        .getMutationCache()
        .getAll()
        .every(
          (m) => m.state.isPaused || m.state.status === 'success' || m.state.status === 'error',
        ),
    'every write settled or waiting',
  );
const paused = (qc: QueryClient, count: number) =>
  until(
    () =>
      qc
        .getMutationCache()
        .getAll()
        .filter((m) => m.state.isPaused).length >= count,
    `${count} writes paused`,
  );

/** Two balances recorded on the metro, parked in the journal queue in that order. */
async function parkTwo(qc: QueryClient): Promise<void> {
  onlineManager.setOnline(false);
  void write(qc, RECORD_BALANCE_KEY, balance);
  void write(qc, RECORD_BALANCE_KEY, nextBalance);
  await paused(qc, 2);
}

afterEach(() => {
  onlineManager.setOnline(true);
  me.value = OWNER;
  for (const client of clients.splice(0)) client.unmount();
});

describe('a session that ends while writes are parked on the device', () => {
  it('keeps the write that went out as the session ended, and sends both once the same person is back', async () => {
    // The connection comes back after hours; the first write asks for a fresh
    // token on its way out, the refresh is refused, and the session ends there.
    let first = true;
    const { api, sent } = server(() => {
      if (first) me.value = null;
      first = false;
    });
    const qc = appClient(api);
    await parkTwo(qc);

    onlineManager.setOnline(true);
    await until(() => sent.length > 0, 'the first write went out');
    await still(qc);

    // Nothing failed and nothing went out a second time with no session.
    expect(statuses(qc)).toEqual(['pending', 'pending']);
    expect(sent).toHaveLength(1);
    expect(unsavedWrites(qc)).toEqual([]);

    me.value = OWNER;
    await replayOfflineMutations(qc);
    await still(qc);

    expect(statuses(qc)).toEqual(['success', 'success']);
    // In the order they were made; the first under its own key, so a request
    // that did reach the server before the session ended is answered, not written twice.
    expect(sent.map((s) => s.key)).toEqual([KEY, KEY, SECOND_KEY]);
  }, 15000);

  it('sends nothing for a write restored with nobody signed in, and sends it once the person signs in', async () => {
    // The tab was closed with two writes parked; by the next start the session
    // had lapsed without a SIGNED_OUT anyone heard.
    const before = appClient(server().api);
    await parkTwo(before);
    const stored = JSON.parse(JSON.stringify(dehydrate(before))) as DehydratedState;
    onlineManager.setOnline(true);

    me.value = null;
    const { api, sent } = server();
    const qc = appClient(api);
    hydrate(qc, stored);
    // Not awaited, as the composition root does not: it settles when the writes do.
    void replayOfflineMutations(qc);
    await still(qc);

    expect(statuses(qc)).toEqual(['pending', 'pending']);
    expect(sent).toEqual([]);
    expect(unsavedWrites(qc)).toEqual([]);

    me.value = OWNER;
    await replayOfflineMutations(qc);
    await still(qc);

    expect(statuses(qc)).toEqual(['success', 'success']);
    expect(sent.map((s) => s.key)).toEqual([KEY, SECOND_KEY]);
  }, 15000);

  it('keeps a write held for a session across a restart', async () => {
    let first = true;
    const earlier = server(() => {
      if (first) me.value = null;
      first = false;
    });
    const before = appClient(earlier.api);
    await parkTwo(before);
    onlineManager.setOnline(true);
    await until(() => earlier.sent.length > 0, 'the first write went out');
    await still(before);
    expect(statuses(before)).toEqual(['pending', 'pending']);
    // Waiting for a session is stored as waiting for a connection is.
    const stored = JSON.parse(JSON.stringify(dehydrate(before))) as DehydratedState;

    const { api, sent } = server();
    const qc = appClient(api);
    hydrate(qc, stored);
    me.value = OWNER;
    await replayOfflineMutations(qc);
    await still(qc);

    expect(statuses(qc)).toEqual(['success', 'success']);
    expect(sent.map((s) => s.key)).toEqual([KEY, SECOND_KEY]);
  }, 15000);
});

describe('a write refused around the end of a session', () => {
  const conflict = () => json({ code: 'NOT_LATEST', message: 'A newer balance exists' }, 409);

  it('is kept for its owner when the refusal arrives after the session ended', async () => {
    // The request was already on its way; the session ended before the answer.
    const answer = Promise.withResolvers<Response>();
    const sent: string[] = [];
    const api: ApiClient = {
      fetch: vi.fn(async (path: string) => {
        if (!onlineManager.isOnline()) throw new TypeError('Failed to fetch');
        sent.push(path);
        return answer.promise;
      }),
    };
    const qc = appClient(api);
    onlineManager.setOnline(false);
    void write(qc, RECORD_BALANCE_KEY, balance);
    await paused(qc, 1);
    onlineManager.setOnline(true);
    await until(() => sent.length === 1, 'the write went out');

    me.value = null;
    answer.resolve(conflict());
    await still(qc);

    expect(unsavedWrites(qc)).toEqual([
      expect.objectContaining({ variables: balance, status: 409, code: 'NOT_LATEST' }),
    ]);
  }, 15000);

  it('is not kept when it names no owner, since nobody could ever be shown it', async () => {
    // A write with no owner recorded, parked and then refused after the
    // session ended. The list is read by owner: kept, it would sit in
    // IndexedDB unseen for good. Only queue writes park (ADR 0012), so this
    // one is built as one.
    const answer = Promise.withResolvers<Response>();
    const qc = appClient(server().api);
    onlineManager.setOnline(false);
    const send = vi.fn(async () => {
      if (!onlineManager.isOnline()) throw new TypeError('Failed to fetch');
      const res = await answer.promise;
      throw new ApiError(res.status, 'NOT_LATEST', 'A newer balance exists');
    });
    void qc
      .getMutationCache()
      .build(qc, { ...PARKED_OFFLINE, mutationKey: ['profile', 'whatever'], mutationFn: send })
      .execute({ id: ACCOUNT_ID })
      .catch(() => undefined);
    await paused(qc, 1);
    onlineManager.setOnline(true);
    await until(() => send.mock.calls.length === 2, 'the write went out');

    me.value = null;
    answer.resolve(conflict());
    await still(qc);

    expect(statuses(qc)).toEqual(['error']);
    expect(unsavedWrites(qc)).toEqual([]);
  }, 15000);

  it('is not brought back when the person signed out and the device was cleared under it', async () => {
    const answer = Promise.withResolvers<Response>();
    const sent: string[] = [];
    const api: ApiClient = {
      fetch: vi.fn(async (path: string) => {
        if (!onlineManager.isOnline()) throw new TypeError('Failed to fetch');
        sent.push(path);
        return answer.promise;
      }),
    };
    const qc = appClient(api);
    onlineManager.setOnline(false);
    void write(qc, RECORD_BALANCE_KEY, balance);
    await paused(qc, 1);
    onlineManager.setOnline(true);
    await until(() => sent.length === 1, 'the write went out');

    // What `signOut()` does: the session ends and the cache is cleared.
    me.value = null;
    qc.clear();
    answer.resolve(conflict());
    await new Promise((r) => setTimeout(r, 50));

    expect(unsavedWrites(qc)).toEqual([]);
  }, 15000);

  it('is kept when it was made while nobody was signed in and refused once they were back', async () => {
    // Saved from a sheet left open as the session ended: it waited for the
    // session, the sheet was gone by then, and nobody else will say it failed.
    const refusing: ApiClient = { fetch: vi.fn(async () => conflict()) };
    const qc = appClient(refusing);
    me.value = null;
    void write(qc, RECORD_BALANCE_KEY, balance);
    await paused(qc, 1);

    me.value = OWNER;
    void replayOfflineMutations(qc);
    await until(() => vi.mocked(refusing.fetch).mock.calls.length > 0, 'the write went out');
    await still(qc);

    expect(refusing.fetch).toHaveBeenCalled();
    expect(unsavedWrites(qc)).toEqual([
      expect.objectContaining({ variables: balance, status: 409, code: 'NOT_LATEST' }),
    ]);
  }, 15000);
});

/**
 * Only a write registered for the offline queue may wait for a session: its
 * code is under its key, so a restart can send it (ADR 0012). Any other write
 * held for a session would be paused, stored, and restored after a restart
 * with nothing to send it. It goes out instead and fails as a 401, the way it
 * fails with no connection, while its screen goes to sign-in (ADR 0015).
 */
describe('a write while nobody is signed in', () => {
  /** How a promise stands after `ms`: settled one way or the other, or still waiting. */
  const within = (promise: Promise<unknown>, ms: number) =>
    Promise.race([
      promise.then(
        () => 'resolved' as const,
        () => 'rejected' as const,
      ),
      new Promise<'pending'>((resolve) => setTimeout(() => resolve('pending'), ms)),
    ]);
  /** A screen's own write: its code is in the screen, nothing is registered under its key. */
  const screenWrite = (qc: QueryClient, api: ApiClient, onAttempt: () => void = () => undefined) =>
    qc.getMutationCache().build(qc, {
      mutationKey: ['goals', 'create'],
      mutationFn: async () => {
        onAttempt();
        const res = await api.fetch('/goals', { method: 'POST', body: '{}' });
        if (res.status === 401) throw new ApiError(401, 'UNAUTHORIZED', 'Sign in required');
        return res.json() as Promise<unknown>;
      },
    });

  it('holds a queue write for the session, sending nothing', async () => {
    const { api, sent } = server();
    const qc = appClient(api);
    me.value = null;

    void write(qc, RECORD_BALANCE_KEY, balance);
    await paused(qc, 1);

    expect(sent).toEqual([]);
    expect(dehydrate(qc).mutations).toHaveLength(1);
  });

  it('does not hold a screen’s own write: it goes out and fails at once, stored nowhere', async () => {
    const { api, sent } = server();
    const qc = appClient(api);
    me.value = null;

    const mutation = screenWrite(qc, api);
    const settled = mutation.execute(undefined);

    // Longer than the retryer's first back-off, after which a held write would have paused.
    expect(await within(settled, 1500)).toBe('rejected');
    await expect(settled).rejects.toMatchObject({ status: 401 });
    expect(sent).toHaveLength(1);
    expect(mutation.state.isPaused).toBe(false);
    expect(dehydrate(qc).mutations).toEqual([]);
  }, 5000);

  it('does not hold a screen’s own write retried after the session ended either', async () => {
    // The first request is lost on the way; by the retry the session is gone.
    const { api, sent } = server();
    const qc = appClient(api);
    let attempts = 0;
    const lossy: ApiClient = {
      fetch: async (path, init) => {
        if (attempts === 1) {
          me.value = null;
          throw new TypeError('Failed to fetch');
        }
        return api.fetch(path, init);
      },
    };

    const mutation = screenWrite(qc, lossy, () => (attempts += 1));
    const settled = mutation.execute(undefined);

    expect(await within(settled, 2500)).toBe('rejected');
    await expect(settled).rejects.toMatchObject({ status: 401 });
    expect(attempts).toBe(2);
    expect(sent).toHaveLength(1);
    expect(mutation.state.isPaused).toBe(false);
    expect(dehydrate(qc).mutations).toEqual([]);
  }, 5000);
});
