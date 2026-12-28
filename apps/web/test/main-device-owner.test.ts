import { afterEach, expect, it, vi } from 'vitest';
import type { App } from 'vue';
import type { PersistedClient } from '@tanstack/query-persist-client-core';

/**
 * TASK-144: the real `main.ts` tells the cache whose session the device holds,
 * and the sign-in screen whether the device took what this tab has. Without the
 * first a stale tab writes over the next person's queue; without the second it
 * promises to keep a write that closing the tab loses.
 */

const idb = vi.hoisted(() => new Map<string, unknown>());
vi.mock('idb-keyval', async (importOriginal) => ({
  ...(await importOriginal<typeof import('idb-keyval')>()),
  get: async (key: string) => idb.get(key),
  update: async (key: string, change: (stored: unknown) => unknown) => {
    idb.set(key, change(idb.get(key)));
  },
}));
const sessionKey = 'sb-127-auth-token';
vi.mock('@/modules/auth/infrastructure/auth-client', () => ({
  createClient: () => ({
    auth: {
      getSession: async () => ({
        data: { session: JSON.parse(localStorage.getItem('sb-127-auth-token') ?? 'null') },
        error: null,
      }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
    },
  }),
}));
vi.mock('@/app/router', async () => {
  const { createMemoryHistory, createRouter } = await import('vue-router');
  const { SignInPage } = await import('@/modules/auth');
  return {
    router: createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: { render: () => null } },
        { path: '/sign-in', name: 'sign-in', component: SignInPage, meta: { public: true } },
      ],
    }),
  };
});
vi.mock('@/app/AccountApp.vue', () => ({ default: { render: () => null } }));

const CACHE = 'REACT_QUERY_OFFLINE_CACHE';
const A = '99999999-9999-4999-8999-999999999999';
const B = '88888888-8888-4888-8888-888888888888';
/** The session as another tab leaves it: this one hears nothing. */
function holdSession(id: string | null) {
  if (id === null) return localStorage.removeItem(sessionKey);
  const claims = { sub: id, session_id: `of-${id}`, exp: 4102444800 };
  localStorage.setItem(
    sessionKey,
    JSON.stringify({
      user: { id, email: `${id[0]}@example.com` },
      access_token: ['x', btoa(JSON.stringify(claims)), 'x'].join('.'),
      refresh_token: 'fixture',
      expires_at: claims.exp,
    }),
  );
}
const ownerOnDisk = () =>
  (
    JSON.parse(String(idb.get(CACHE) ?? 'null')) as PersistedClient | null
  )?.clientState.queries.find(({ queryKey }) => queryKey[1] === 'owner')?.state.data;

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** A's tab open with a write parked in it, and then B's cache put in place of A's on the device. */
async function staleTab() {
  vi.stubGlobal('fetch', async () => {
    throw new TypeError('Failed to fetch');
  });
  document.body.innerHTML = '<div id="app"></div>';
  holdSession(A);
  const { onlineManager } = await import('@tanstack/vue-query');
  onlineManager.setOnline(false);
  await import('@/app/main');
  const { queryClient } = await import('@/app/query');
  const { useSessionStore } = await import('@/modules/auth');
  const { PARKED_OFFLINE } = await import('@/shared/api/offline-write');
  const root = document.querySelector('#app') as Element & { __vue_app__?: App };
  await vi.waitFor(() => expect(root.__vue_app__).toBeDefined());
  await vi.waitFor(() => expect(ownerOnDisk()).toBe(A));
  void queryClient
    .getMutationCache()
    .build(queryClient, {
      ...PARKED_OFFLINE,
      retryDelay: 0,
      mutationKey: ['test'],
      mutationFn: () => fetch('/'),
    })
    .execute({ ownerId: A })
    .catch(() => undefined);
  await vi.waitFor(() =>
    expect(JSON.parse(String(idb.get(CACHE))).clientState.mutations).toHaveLength(1),
  );

  const theirs = JSON.parse(String(idb.get(CACHE))) as PersistedClient;
  for (const q of theirs.clientState.queries) if (q.queryKey[1] === 'owner') q.state.data = B;
  theirs.clientState.mutations = [];
  const snapshot = JSON.stringify(theirs);
  idb.set(CACHE, snapshot);
  return { queryClient, store: useSessionStore(), snapshot };
}

it('guards the next person’s cache, says what only the tab has, and follows them', async () => {
  const { queryClient, store, snapshot } = await staleTab();
  // Nobody is signed in by now, and the device holds B's cache.
  holdSession(null);
  store.follow(null, null);

  await vi.waitFor(
    () =>
      expect(document.querySelector('[data-testid="parked"]')?.textContent ?? '').toContain(
        '1 запись только в этой вкладке.',
      ),
    { timeout: 3000 },
  );
  expect(idb.get(CACHE)).toBe(snapshot);

  // B signs in again. The tab hears nothing, and gets a late answer: not a wake,
  // which would read the session before the save does.
  holdSession(B);
  const written = vi.spyOn(idb, 'set');
  queryClient.setQueryData(['late'], []);

  await vi.waitFor(() => expect(store.user?.id).toBe(B), { timeout: 3000 });
  expect(written.mock.calls[0]).toEqual([CACHE, snapshot]);
});
