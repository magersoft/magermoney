import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope, type EffectScope } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import {
  QueryClient,
  focusManager,
  hydrate,
  onlineManager,
  type DehydratedState,
} from '@tanstack/vue-query';
import samples from './fixtures/parked-writes.json';

/**
 * Tabs share one session store, the browser's. Each tab also remembers who it
 * thinks is signed in, and learns otherwise from the auth SDK's events. A tab
 * the phone froze in the background hears nothing while it sleeps. If another
 * tab signs the person out and someone else in, the frozen tab wakes up still
 * believing in the first person, while every token it reads is the second
 * person's. TanStack resumes the writes parked in it as soon as the connection
 * is back, which can be before the SDK has said a word.
 *
 * In these tests the SDK never says it in time: its event reaches this tab only
 * when the test delivers it, and the retries run back to back, so nothing the
 * SDK might do during a back-off can rescue a write.
 */

interface DeviceSession {
  access_token: string;
  user: { id: string; email: string };
}

/** The session store every tab on the device shares, and what reading it returns. */
const device: { session: DeviceSession | null; refreshFailed: boolean } = {
  session: null,
  refreshFailed: false,
};
const getSession = vi.fn(async () =>
  device.refreshFailed
    ? { data: { session: null }, error: new Error('Failed to fetch') }
    : { data: { session: device.session }, error: null },
);
/** The SDK's listener in this tab. Called by the test, late, as a frozen tab hears it. */
let sdkEvent: (event: string, session: DeviceSession | null) => void = () => undefined;
vi.mock('@/modules/auth/infrastructure/auth-client', () => ({
  createClient: () => ({
    auth: {
      getSession,
      onAuthStateChange: (listener: typeof sdkEvent) => {
        sdkEvent = listener;
        return { data: { subscription: { unsubscribe: () => undefined } } };
      },
      signOut: vi.fn(async () => ({ error: null })),
    },
  }),
}));

const { registerOfflineWrites } = await import('../src/app/offline-writes.js');
const { defaultQueryOptions } = await import('../src/app/query.js');
const { bindCacheToSession } = await import('../src/app/session-cache.js');
const { useSession } = await import('../src/modules/auth/index.js');
const { ACCOUNTS_KEY, RECORD_BALANCE_KEY } = await import('../src/modules/accounts/offline.js');
const { CACHE_OWNER_KEY } = await import('../src/shared/api/cache-owner.js');
const { createApiClient } = await import('../src/shared/api/client.js');
const { SessionMutationCache } = await import('../src/shared/api/session-hold.js');
const { unsavedWrites } = await import('../src/shared/api/unsaved-writes.js');

const A = '99999999-9999-4999-8999-999999999999';
const B = '88888888-8888-4888-8888-888888888888';
const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111';
const KEY = '0f8d3c1e-5b7a-4c2d-9e6f-1a2b3c4d5e6f';

const base64url = (value: unknown) =>
  btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
/** Whose each token is, as the API would find out by checking its signature. */
const tokenOwner = new Map<string, string>();
/** A token shaped as Supabase issues them: a JWT whose subject is the user. */
function sessionOf(userId: string): DeviceSession {
  const token = [
    base64url({ alg: 'HS256', typ: 'JWT' }),
    base64url({ sub: userId, role: 'authenticated', exp: 4102444800 }),
    'signature',
  ].join('.');
  tokenOwner.set(token, userId);
  return { access_token: token, user: { id: userId, email: `${userId}@example.com` } };
}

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

/** Every request that reached the API, and whose token it carried (`null`: none). */
let requests: { path: string; as: string | null }[];
/** The next request is lost on the way, as on a flaky connection. */
let dropNext = false;
const api = vi.fn(async (url: string, init: RequestInit = {}) => {
  if (!onlineManager.isOnline() || dropNext) {
    dropNext = false;
    throw new TypeError('Failed to fetch');
  }
  const bearer = new Headers(init.headers).get('authorization')?.replace(/^Bearer /, '');
  const as = bearer === undefined ? null : (tokenOwner.get(bearer) ?? 'forged');
  requests.push({ path: new URL(url).pathname, as });
  if (as === null) return json({ code: 'UNAUTHORIZED', message: 'Sign in required' }, 401);
  return json(entryDto, 201);
});

const scopes: EffectScope[] = [];
const clients: QueryClient[] = [];

/** A tab as the composition root wires it, opened while A is signed in on the device. */
async function openTabAsA() {
  device.session = sessionOf(A);
  setActivePinia(createPinia());
  const session = useSession();
  await session.whenReady();
  const ownerId = () => session.user.value?.id ?? null;
  const client = createApiClient('http://api.test', session.getAccessToken, ownerId);
  const qc = new QueryClient({
    defaultOptions: {
      ...defaultQueryOptions,
      mutations: { ...defaultQueryOptions.mutations, retryDelay: 0 },
    },
    mutationCache: new SessionMutationCache(),
  });
  qc.mount();
  clients.push(qc);
  registerOfflineWrites(qc, client, ownerId);
  const scope = effectScope();
  scopes.push(scope);
  await scope.run(() => bindCacheToSession(qc, ownerId, Promise.resolve()));
  return { qc, session, client };
}

async function until(done: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (done()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`Never happened: ${what}`);
}
const ticks = () => new Promise((r) => setTimeout(r, 50));

/** A's accounts on screen, and a balance A recorded on the metro, parked in the tab. */
async function parkBalanceOfA(qc: QueryClient): Promise<void> {
  qc.setQueryData(ACCOUNTS_KEY, [
    { id: ACCOUNT_ID, name: 'Alfa', balance: '100', balanceRecordedAt: null },
  ]);
  onlineManager.setOnline(false);
  void qc
    .getMutationCache()
    .build(qc, { mutationKey: RECORD_BALANCE_KEY })
    .execute({ ownerId: A, id: ACCOUNT_ID, input: { amount: '120' }, idempotencyKey: KEY })
    .catch(() => undefined);
  await until(() => qc.getMutationCache().getAll()[0]?.state.isPaused === true, 'parked');
}

/** The connection is back and the tab has read the session at least once since. */
async function wakeUp(): Promise<void> {
  const reads = getSession.mock.calls.length;
  onlineManager.setOnline(true);
  await until(() => getSession.mock.calls.length > reads, 'the tab read the session');
  // The retries run back to back; this is long enough for all of them.
  await ticks();
}

const writesOf = (qc: QueryClient, owner: string) =>
  qc
    .getMutationCache()
    .getAll()
    .filter((m) => (m.state.variables as { ownerId?: string } | undefined)?.ownerId === owner);

beforeEach(() => {
  requests = [];
  device.refreshFailed = false;
  getSession.mockClear();
  vi.stubGlobal('fetch', api);
  vi.stubGlobal('caches', { delete: vi.fn(async () => true) });
});

afterEach(() => {
  vi.unstubAllGlobals();
  onlineManager.setOnline(true);
  focusManager.setFocused(undefined);
  dropNext = false;
  for (const scope of scopes.splice(0)) scope.stop();
  for (const client of clients.splice(0)) client.unmount();
});

describe('a tab that slept while another tab changed who is signed in', { timeout: 15000 }, () => {
  it('sends none of A’s writes under B’s token once B has signed in elsewhere', async () => {
    const { qc, session } = await openTabAsA();
    await parkBalanceOfA(qc);

    // Another tab: A signs out, B signs in. This tab is frozen and hears nothing.
    device.session = sessionOf(B);
    await wakeUp();

    expect(requests).toEqual([]);
    // By ADR 0011, someone else signing in removes A's writes and A's cache.
    expect(session.user.value?.id).toBe(B);
    expect(qc.getQueryData(CACHE_OWNER_KEY)).toBe(B);
    expect(writesOf(qc, A)).toEqual([]);
    expect(unsavedWrites(qc)).toEqual([]);
    expect(qc.getQueryData(ACCOUNTS_KEY)).toBeUndefined();
  });

  it('holds A’s write while nobody is signed in on the device, and sends it under A once A is back', async () => {
    const { qc, session } = await openTabAsA();
    await parkBalanceOfA(qc);

    // A's session ended in another tab, and nobody has signed in since.
    device.session = null;
    await wakeUp();

    expect(requests).toEqual([]);
    expect(session.user.value).toBeNull();
    expect(writesOf(qc, A).map((m) => [m.state.status, m.state.isPaused])).toEqual([
      ['pending', true],
    ]);
    expect(unsavedWrites(qc)).toEqual([]);

    // A signs in again in the other tab, and this time the tab hears it.
    device.session = sessionOf(A);
    sdkEvent('SIGNED_IN', device.session);
    await until(() => writesOf(qc, A)[0]?.state.status === 'success', 'the write went out');

    expect(requests).toEqual([{ path: `/accounts/${ACCOUNT_ID}/balances`, as: A }]);
  });

  it('sends none of A’s screen writes under B’s token either', async () => {
    // A write a screen makes with its own `mutationFn` names no owner: it goes
    // as whoever the tab followed when it was made. Such a write fails at once
    // with no connection (ADR 0012), but one whose request was dropped is
    // retried, and in a tab gone to the background the retry waits for focus.
    const { qc, client } = await openTabAsA();
    focusManager.setFocused(false);
    dropNext = true;
    void qc
      .getMutationCache()
      .build(qc, {
        mutationFn: (input: { amount: string }) =>
          client.fetch('/expenses', { method: 'POST', body: JSON.stringify(input) }),
      })
      .execute({ amount: '35' })
      .catch(() => undefined);
    await until(
      () => qc.getMutationCache().getAll()[0]?.state.isPaused === true,
      'the retry waits for focus',
    );

    device.session = sessionOf(B);
    const reads = getSession.mock.calls.length;
    focusManager.setFocused(true);
    await until(() => getSession.mock.calls.length > reads, 'the tab read the session');
    await ticks();

    expect(requests).toEqual([]);
    expect(qc.getMutationCache().getAll()).toEqual([]);
  });

  it('sends A’s screen writes under A’s token while A is signed in', async () => {
    const { client } = await openTabAsA();

    await client.fetch('/expenses', { method: 'POST', body: '{}' });

    expect(requests).toEqual([{ path: '/expenses', as: A }]);
  });

  it('keeps A signed in when the token could not be refreshed, since the session is still on the device', async () => {
    const { session } = await openTabAsA();

    device.refreshFailed = true;
    expect(await session.getAccessToken()).toBeNull();

    expect(session.user.value?.id).toBe(A);
  });
});

/** A write as an earlier start parked it in IndexedDB, and the request it must become. */
type Sample = {
  sends: [method: string, path: string, body: unknown, idempotencyKey: string | null];
  mutation: DehydratedState['mutations'][number];
};
const parked = samples.writes as unknown as Sample[];
const pendingIds = samples.queries as unknown as DehydratedState['queries'];
/** Whose writes the samples are. */
const SAMPLED_OWNER = A;

describe('every write this release can park', () => {
  /** The writes resumed in a tab that believes in their owner, with `token` on the device. */
  async function resumeWith(token: string, { mutation }: Sample): Promise<void> {
    const qc = new QueryClient({
      defaultOptions: {
        ...defaultQueryOptions,
        mutations: { ...defaultQueryOptions.mutations, retryDelay: 0 },
      },
    });
    qc.mount();
    clients.push(qc);
    registerOfflineWrites(
      qc,
      createApiClient('http://api.test', async () => token),
      () => SAMPLED_OWNER,
    );
    hydrate(qc, { queries: pendingIds, mutations: [mutation] });
    await qc.resumePausedMutations();
  }

  it.each(parked)(
    'never sends $mutation.mutationKey with another account’s token',
    async (sample) => {
      await resumeWith(sessionOf(B).access_token, sample);

      expect(requests).toEqual([]);
    },
  );

  it.each(parked)('sends $mutation.mutationKey with its owner’s token', async (sample) => {
    await resumeWith(sessionOf(SAMPLED_OWNER).access_token, sample);

    expect(requests).toEqual([{ path: sample.sends[1], as: SAMPLED_OWNER }]);
  });
});
