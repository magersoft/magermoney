import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, disposePinia, setActivePinia } from 'pinia';
import { QueryClient, onlineManager } from '@tanstack/vue-query';
import { err, ok } from 'neverthrow';
import { effectScope, ref } from 'vue';
import { testBinding } from './fixtures/privacy';
import { createPinReset, useSession, useSessionStore } from '../src/modules/auth';
import { authFetch, supabase } from '../src/modules/auth/infrastructure/supabase';
import { createApiClient } from '../src/shared/api/client';
import { CACHE_OWNER_KEY } from '../src/shared/api/cache-owner';
import { SessionMutationCache } from '../src/shared/api/session-hold';
import { PARKED_OFFLINE } from '../src/shared/api/offline-write';
import { bindCacheToSession } from '../src/app/session-cache';
import type { Privacy } from '../src/shared/privacy';

// Real auth-js and mutation cache. The transport is the only stand-in.
const key = 'sb-127-auth-token';
const owner = crypto.randomUUID();
const sid = crypto.randomUUID();
const expiry = Math.floor(Date.now() / 1000);
const credentials = (exp: number) => ({
  user: { id: owner },
  access_token: ['x', btoa(JSON.stringify({ sub: owner, session_id: sid, exp })), 'x'].join('.'),
  refresh_token: crypto.randomUUID(),
  expires_in: 3600,
  expires_at: exp,
  token_type: 'bearer',
});

const fresh = credentials(expiry + 3600);
const network = vi.fn<typeof fetch>();
const isStored = () => localStorage.getItem(key) !== null;

describe('auth-js refresh policy', () => {
  let pinia: ReturnType<typeof createPinia>;
  beforeEach(() => {
    pinia = createPinia();
    setActivePinia(pinia);
    localStorage.setItem(key, JSON.stringify(credentials(expiry - 7200)));
    vi.stubGlobal('WebSocket', class {});
    vi.stubGlobal('fetch', network);
    network.mockReset();
  });
  afterEach(async () => {
    vi.useRealTimers();
    disposePinia(pinia);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.removeItem(key);
    onlineManager.setOnline(true);
  });

  it('holds a new write offline and sends it once under the original subject after refresh', async () => {
    let connected = false;
    vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => connected);
    onlineManager.setOnline(false);
    const client = new QueryClient({ mutationCache: new SessionMutationCache() });
    client.setQueryData(CACHE_OWNER_KEY, owner);
    const scope = effectScope();
    const session = useSession(async () => client.getQueryData<string>(CACHE_OWNER_KEY));
    const store = useSessionStore();
    const writes: boolean[] = [];
    network.mockImplementation(async (url, init) => {
      if (String(url).includes('grant_type=refresh_token')) return Response.json(fresh);
      writes.push(
        new Headers(init?.headers).get('authorization') === 'Bearer ' + fresh.access_token,
      );
      return Response.json({});
    });
    try {
      await scope.run(() =>
        bindCacheToSession(
          client,
          () => (store.localOnly ? null : (store.user?.id ?? null)),
          Promise.resolve(),
        ),
      );
      await session.whenReady();
      expect(store.user?.id).toBe(owner);
      expect(store.localOnly).toBe(true);
      const api = createApiClient('http://localhost', session.getAccessToken);
      const write = client.getMutationCache().build(client, {
        ...PARKED_OFFLINE,
        mutationKey: ['test'],
        mutationFn: async ({ ownerId }: { ownerId: string }) =>
          api.fetch('/write', { owner: ownerId, method: 'POST' }),
      });
      const done = write.execute({ ownerId: owner });
      await vi.waitFor(() => expect(write.state.isPaused).toBe(true));
      expect(network.mock.calls.length).toBe(0);
      connected = true;
      onlineManager.setOnline(true);
      window.dispatchEvent(new Event('online'));
      await done;
      window.dispatchEvent(new Event('online'));
      await client.resumePausedMutations();
      expect(writes).toEqual([true]);
      expect(store.localOnly).toBe(false);
      expect(isStored()).toBe(true);
    } finally {
      scope.stop();
      client.clear();
    }
  });

  it.each([
    'refresh_token_not_found',
    'user_not_found',
    'session_expired',
    'refresh_token_already_used',
    'validation_failed',
  ])('goes to sign-in on %s', async (code) => {
    network.mockResolvedValue(Response.json({ error_code: code }, { status: 400 }));
    const session = useSession(async () => owner);
    await session.whenReady();
    expect(network.mock.calls.length).toBeGreaterThan(0);
    expect(isStored()).toBe(false);
    expect(session.user.value).toBeNull();
  });

  it.each([500, 503, 599, 429, 408, 401, 200])(
    'treats a portal or service failure (%s) as retryable',
    async (status) => {
      network.mockResolvedValue(new Response('<html>WiFi</html>', { status }));
      await expect(
        authFetch('http://localhost/auth/v1/token?grant_type=refresh_token'),
      ).rejects.toThrow(TypeError);
    },
  );

  it.each([400, 401, 403])(
    'accepts a new provider rejection on %s but ignores unrelated JSON',
    async (status) => {
      const url = 'http://localhost/auth/v1/token?grant_type=refresh_token';
      for (const body of [
        { code: 'new_code' },
        { error: 'unknown', error_description: 'Provider error' },
        { code: status, msg: 'Provider error' },
      ]) {
        network.mockResolvedValueOnce(Response.json(body, { status }));
        expect((await authFetch(url)).status).toBe(status);
      }
      network.mockResolvedValueOnce(Response.json({ portal: true }, { status }));
      await expect(authFetch(url)).rejects.toThrow(TypeError);
    },
  );

  it.each([401, 403])('ignores a portal error without a description on %s', async (status) => {
    network.mockResolvedValueOnce(Response.json({ error: 'login required' }, { status }));
    await expect(
      authFetch('http://localhost/auth/v1/token?grant_type=refresh_token'),
    ).rejects.toThrow(TypeError);
  });

  it('does not treat a 422 with a GoTrue code as a refusal', async () => {
    network.mockResolvedValueOnce(
      Response.json({ error_code: 'validation_failed' }, { status: 422 }),
    );
    await expect(
      authFetch('http://localhost/auth/v1/token?grant_type=refresh_token'),
    ).rejects.toThrow(TypeError);
  });

  it('does not pass on a refusal that belongs to a different device session', async () => {
    network.mockImplementation(async () => {
      localStorage.removeItem(key);
      return Response.json({ error_code: 'refresh_token_already_used' }, { status: 400 });
    });
    await expect(
      authFetch('http://localhost/auth/v1/token?grant_type=refresh_token'),
    ).rejects.toThrow(TypeError);
  });

  it.each([true, false])(
    'keeps refreshing at 3.5s, allowing only the matching cache through (cached=%s)',
    async (cached) => {
      vi.useFakeTimers();
      const response = Promise.withResolvers<Response>();
      network.mockReturnValue(response.promise);
      const session = useSession(async () => (cached ? owner : undefined));
      const ready = vi.fn();
      const started = session.whenReady().then(ready);
      await vi.advanceTimersByTimeAsync(3501);
      const exposed = session.user.value?.id;
      const early = ready.mock.calls.length;
      expect(network.mock.calls.length).toBe(1);
      response.resolve(Response.json({ ...fresh, refresh_token: crypto.randomUUID() }));
      await vi.advanceTimersByTimeAsync(1500);
      await started;
      await supabase().auth.getSession();
      expect(early).toBe(cached ? 1 : 0);
      expect(exposed).toBe(cached ? owner : undefined);
      expect(session.user.value?.id).toBe(owner);
      expect(useSessionStore().localOnly).toBe(false);
      expect(network.mock.calls.length).toBe(1);
    },
  );

  it('bounds a stalled request and does not follow portal redirects', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort());
    network.mockImplementation(async (_, init) => {
      init?.signal?.throwIfAborted();
      return Response.json(fresh);
    });
    await expect(
      authFetch('http://localhost/auth/v1/token?grant_type=refresh_token'),
    ).rejects.toThrow(TypeError);
    expect(timeout).toHaveBeenCalledWith(25000);
    expect(network.mock.calls[0]?.[1]?.redirect).toBe('error');
  });

  it('keeps the session after rate limiting and a captive portal, then accepts recovery', async () => {
    let attempt = 0;
    network.mockImplementation(async () => {
      attempt++;
      if (attempt === 1) return Response.json({ code: 'over_request_rate_limit' }, { status: 429 });
      if (attempt === 2) return new Response('<html>WiFi</html>', { status: 403 });
      if (attempt === 3) return Response.json({}, { status: 200 });
      return Response.json(fresh);
    });
    const session = useSession(async () => owner);
    await session.whenReady();
    expect(isStored()).toBe(true);
    expect(useSessionStore().localOnly).toBe(true);
    expect(session.user.value?.id).toBe(owner);
    await vi.waitFor(() => expect(useSessionStore().localOnly).toBe(false), { timeout: 3500 });
    expect(attempt).toBe(4);
    expect(session.user.value?.id).toBe(owner);
  });

  it('says "later" while the SDK keeps a failed refresh to itself, then starts the PIN reset', async () => {
    vi.useFakeTimers();
    network.mockRejectedValue(new TypeError('no route'));
    const session = useSession(async () => owner);
    await session.whenReady();
    const rows = new Map<string, unknown>([
      [
        owner,
        {
          version: 1,
          owner,
          revision: 1,
          hidden: false,
          hideGeneration: 0,
          binding: testBinding(),
        },
      ],
    ]);
    const reset = createPinReset({ locked: ref(true) } as unknown as Privacy, {
      get: async (id) => rows.get(id),
      update: async (id, change) => void rows.set(id, change(rows.get(id))),
    });
    const first = reset.start();
    await vi.advanceTimersByTimeAsync(40_000);
    expect(await first).toEqual(err('later'));

    // The server is back, and the SDK does not even ask it.
    network.mockReset();
    network.mockImplementation(async (url) =>
      Response.json(String(url).includes('/token') ? credentials(expiry + 7200) : { id: owner }),
    );
    expect(await reset.start()).toEqual(err('later'));
    expect(network).not.toHaveBeenCalled();
    expect(session.user.value?.id).toBe(owner);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(await reset.start()).toEqual(ok(undefined));
    expect(session.user.value).toBeNull();
    expect(isStored()).toBe(false);
  });
});

afterAll(async () => {
  await supabase().auth.dispose();
});
