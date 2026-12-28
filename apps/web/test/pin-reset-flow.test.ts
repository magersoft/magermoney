import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createApp, h, type App } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import type { AuthChangeEvent } from '@supabase/supabase-js';
import type { PrivacyRecord } from '@/shared/privacy';
import { testBinding } from './fixtures/privacy';

/**
 * TASK-113: "Forgot PIN" from the gate to the way back, with the app's own
 * session, routing, queue, sign-in and callback pages. The auth SDK, the API
 * and the disk are stand-ins.
 */

const server = vi.hoisted(() => ({
  listener: undefined as ((event: string, session: unknown) => void) | undefined,
  session: null as unknown,
  signOut: vi.fn(),
  signInWithOtp: vi.fn(),
  signInWithOAuth: vi.fn(),
  exchangeCodeForSession: vi.fn(),
}));
vi.mock('@/modules/auth/infrastructure/auth-client', () => ({
  createClient: () => ({
    auth: {
      getSession: async () => ({ data: { session: server.session }, error: null }),
      getUser: async () => ({ error: null }),
      signOut: server.signOut,
      signInWithOtp: server.signInWithOtp,
      signInWithOAuth: server.signInWithOAuth,
      exchangeCodeForSession: server.exchangeCodeForSession,
      onAuthStateChange: (listener: (event: AuthChangeEvent, session: unknown) => void) => {
        server.listener = listener as typeof server.listener;
        return { data: { subscription: { unsubscribe: () => undefined } } };
      },
    },
  }),
}));

const { i18n } = await import('@/app/i18n');
const { bindPrivacy } = await import('@/app/privacy');
const { defaultQueryOptions } = await import('@/app/query');
const { bindCacheToSession } = await import('@/app/session-cache');
const { startRouting } = await import('@/app/start-routing');
const { AuthCallbackPage, createPinReset, PIN_RESET_KEY, SignInPage, useSession } =
  await import('@/modules/auth');
const { SIGN_OUT_CHANNEL } = await import('@/modules/auth/infrastructure/sign-out-channel');
const { CACHE_OWNER_KEY } = await import('@/shared/api/cache-owner');
const { PARKED_OFFLINE } = await import('@/shared/api/offline-write');
const { PENDING_IDS_KEY } = await import('@/shared/api/pending-ids');
const { SessionMutationCache } = await import('@/shared/api/session-hold');
const { UNSAVED_KEY } = await import('@/shared/api/unsaved-writes');
const { PRIVACY_KEY } = await import('@/shared/privacy');

const OWNER = '99999999-9999-4999-8999-999999999999';
const OTHER = '88888888-8888-4888-8888-888888888888';
const sessionOf = (id: string, sessionId: string) => ({
  user: { id, email: null },
  access_token: ['x', btoa(JSON.stringify({ sub: id, session_id: sessionId })), 'x'].join('.'),
});
function signIn(id: string, sessionId: string) {
  server.session = sessionOf(id, sessionId);
  server.listener?.('SIGNED_IN', server.session);
  return { data: { session: server.session }, error: null };
}

let app: App | undefined;
let host: HTMLElement;
const rows = new Map<string, unknown>();
const disk = {
  get: async (key: string) => structuredClone(rows.get(key)),
  update: async (key: string, change: (raw: unknown) => unknown) => {
    rows.set(key, structuredClone(change(structuredClone(rows.get(key)))));
  },
};
const lock = () => (rows.get(OWNER) as PrivacyRecord).binding;

beforeEach(() => {
  rows.clear();
  rows.set(OWNER, {
    version: 1,
    owner: OWNER,
    hidden: false,
    hideGeneration: 0,
    revision: 3,
    binding: testBinding(),
  });
  server.session = sessionOf(OWNER, 'before');
  server.signOut.mockReset().mockImplementation(async () => {
    server.session = null;
    server.listener?.('SIGNED_OUT', null);
    return { error: null };
  });
  // Left pending: happy-dom loses a form's siblings when Vue swaps it for "check your e-mail".
  server.signInWithOtp.mockReset().mockReturnValue(new Promise(() => undefined));
  server.signInWithOAuth.mockReset().mockResolvedValue({ error: null });
  server.exchangeCodeForSession.mockReset();
});
afterEach(() => {
  app?.unmount();
  host.remove();
  history.replaceState(null, '', '/');
});

/** The gate in front of a screen, with everything the phone holds for the owner. */
async function atTheGate() {
  const pinia = createPinia();
  setActivePinia(pinia);
  const session = useSession();
  const ownerId = () => session.user.value?.id ?? null;
  const privacy = bindPrivacy(session, disk);
  const reset = createPinReset(privacy, disk);
  const qc = new QueryClient({
    defaultOptions: defaultQueryOptions,
    mutationCache: new SessionMutationCache(),
  });
  const sent = vi.fn(async () => ownerId());
  qc.setQueryData(CACHE_OWNER_KEY, OWNER);
  qc.setQueryData(['accounts'], ['cached']);
  qc.setQueryData(PENDING_IDS_KEY, { temporary: 'real' });
  qc.setQueryData(UNSAVED_KEY, [{ id: 'w', variables: { ownerId: OWNER } }]);

  const blank = { render: () => h('i') };
  const routes = createMemoryHistory();
  routes.replace('/accounts?view=all');
  const router = createRouter({
    history: routes,
    routes: [
      { path: '/', component: blank },
      { path: '/accounts', name: 'accounts', component: blank },
      { path: '/sign-in', name: 'sign-in', component: SignInPage, meta: { public: true } },
      {
        path: '/auth/callback',
        name: 'auth-callback',
        component: AuthCallbackPage,
        meta: { public: true },
      },
    ],
  });
  app = createApp(RouterView);
  app.use(pinia).use(i18n).use(VueQueryPlugin, { queryClient: qc });
  app.provide(PRIVACY_KEY, privacy);
  app.provide(PIN_RESET_KEY, reset);
  app.onUnmount(privacy.dispose);
  await Promise.all([
    startRouting(app, router, session, privacy.locked, reset.takeId),
    bindCacheToSession(qc, ownerId, Promise.resolve()),
  ]);
  host = document.createElement('div');
  document.body.append(host);
  app.mount(host);
  await vi.waitFor(() => expect(privacy.covered.value).toBe(true));
  await vi.waitFor(() => expect(privacy.enabled.value).toBe(true));

  const elsewhere = vi.fn();
  const channel = new BroadcastChannel(SIGN_OUT_CHANNEL);
  channel.onmessage = elsewhere;
  app.onUnmount(() => channel.close());

  /** Asks for the reset, with one write left waiting on the phone. */
  async function forgot() {
    expect((await reset.start()).isOk()).toBe(true);
    void qc
      .getMutationCache()
      .build(qc, { ...PARKED_OFFLINE, mutationFn: sent })
      .execute({ ownerId: OWNER })
      .catch(() => undefined);
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('sign-in'));
  }
  /** Asks for a link and returns the address the e-mail leads to. */
  async function link() {
    const input = host.querySelector<HTMLInputElement>('input[type=email]')!;
    input.value = 'person@example.com';
    input.dispatchEvent(new Event('input'));
    await vi.waitFor(() =>
      expect(host.querySelector<HTMLButtonElement>('[type=submit]')!.disabled).toBe(false),
    );
    host.querySelector<HTMLButtonElement>('[type=submit]')!.click();
    await vi.waitFor(() => expect(server.signInWithOtp).toHaveBeenCalled());
    return new URL(server.signInWithOtp.mock.lastCall![0].options.emailRedirectTo);
  }
  async function open(url: URL, query = 'code=x') {
    const at = `${url.pathname}${url.search}&${query}`;
    history.replaceState(null, '', at);
    await router.push(at);
  }
  return { router, qc, privacy, reset, sent, elsewhere, forgot, link, open, session };
}

it('brings the owner back without the lock and sends what waited, once', async () => {
  const { router, qc, privacy, reset, sent, elsewhere, forgot, link, open } = await atTheGate();
  await forgot();

  // Same path as a lapse: nothing on the phone was cleared, nobody was told the person left.
  expect(router.currentRoute.value.query.redirect).toBe('/accounts?view=all');
  expect(host.querySelector('[data-testid=parked]')).not.toBeNull();
  expect(sent).not.toHaveBeenCalled();
  expect(qc.getQueryData(['accounts'])).toEqual(['cached']);
  expect(qc.getQueryData(PENDING_IDS_KEY)).toEqual({ temporary: 'real' });
  expect(qc.getQueryData(UNSAVED_KEY)).toHaveLength(1);
  expect(lock()).not.toBeNull();

  const url = await link();
  expect(url.searchParams.get('redirect')).toBe('/accounts?view=all');
  server.exchangeCodeForSession.mockImplementation(async () => signIn(OWNER, 'after'));
  await open(url);

  await vi.waitFor(() => expect(reset.state.value).toBe('done'));
  await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/accounts?view=all'));
  await vi.waitFor(() => expect(privacy.covered.value).toBe(false));
  expect(lock()).toBeNull();
  await vi.waitFor(() => expect(sent).toHaveBeenCalledOnce());
  expect(await sent.mock.results[0]!.value).toBe(OWNER);
  expect(qc.getQueryData(PENDING_IDS_KEY)).toEqual({ temporary: 'real' });
  expect(qc.getQueryData(UNSAVED_KEY)).toHaveLength(1);
  expect(elsewhere).not.toHaveBeenCalled();
});

it('carries the request through Google too', async () => {
  const { forgot, router } = await atTheGate();
  await forgot();
  host.querySelector<HTMLButtonElement>('button[type=button]')!.click();
  await vi.waitFor(() => expect(server.signInWithOAuth).toHaveBeenCalled());
  const to = new URL(server.signInWithOAuth.mock.lastCall![0].options.redirectTo);
  expect(to.searchParams.get('reset')).toBe(router.currentRoute.value.query.reset);
  expect(to.searchParams.get('reset')).toBe((rows.get('pin-reset') as { id: string }).id);
});

it('another account gets its own app and an empty phone, the lock stays for its owner', async () => {
  const { router, qc, privacy, reset, sent, forgot, link, open } = await atTheGate();
  await forgot();
  const url = await link();
  expect(url.searchParams.get('redirect')).toBe('/accounts?view=all');
  server.exchangeCodeForSession.mockImplementation(async () => signIn(OTHER, 'theirs'));
  await open(url);

  await vi.waitFor(() => expect(qc.getQueryData(CACHE_OWNER_KEY)).toBe(OTHER));
  // The address in the link is the previous person's screen (ADR 0017).
  await vi.waitFor(() => expect(router.currentRoute.value.name).not.toBe('auth-callback'));
  expect(router.currentRoute.value.fullPath).toBe('/');
  await vi.waitFor(() => expect(privacy.covered.value).toBe(false));
  expect(qc.getMutationCache().getAll()).toEqual([]);
  expect(qc.getQueryData(UNSAVED_KEY)).toEqual([]);
  expect(sent).not.toHaveBeenCalled();
  expect(reset.state.value).toBeNull();
  expect(lock()).not.toBeNull();
  await vi.waitFor(() => expect(rows.get('pin-reset')).toBeUndefined());
});

it('after a cancel an ordinary sign-in sends the queue and asks for the PIN', async () => {
  const { router, privacy, reset, sent, forgot, link, open } = await atTheGate();
  await forgot();
  const { redirect, reset: id } = router.currentRoute.value.query;
  await reset.cancel(String(id));
  await router.replace({ name: 'sign-in', query: { redirect } });
  const url = await link();
  expect(url.searchParams.has('reset')).toBe(false);
  server.exchangeCodeForSession.mockImplementation(async () => signIn(OWNER, 'after'));
  await open(url);

  await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('accounts'));
  await vi.waitFor(() => expect(sent).toHaveBeenCalledOnce());
  await vi.waitFor(() => expect(privacy.enabled.value).toBe(true));
  expect(privacy.locked.value).toBe(true);
  expect(reset.state.value).toBeNull();
  expect(lock()).not.toBeNull();
});

it('a refused link ends the request and leaves the lock and the queue', async () => {
  const { reset, sent, forgot, link, open } = await atTheGate();
  await forgot();
  const url = await link();
  await open(url, 'error=access_denied');
  await vi.waitFor(() => expect(host.querySelector('h1')?.textContent).toContain('не сработала'));
  await vi.waitFor(() => expect(rows.get('pin-reset')).toBeUndefined());
  expect(server.exchangeCodeForSession).not.toHaveBeenCalled();
  expect(sent).not.toHaveBeenCalled();
  expect(reset.state.value).toBeNull();
  expect(lock()).not.toBeNull();
});

it('reports a full device while asking for the link instead of waiting forever', async () => {
  const { session } = await atTheGate();
  server.signInWithOtp.mockRejectedValue(new DOMException('full', 'QuotaExceededError'));
  expect((await session.signInWithMagicLink('person@example.com')).isErr()).toBe(true);
});

it.each(['//evil.test', 'https://evil.test/accounts', '/\\evil.test'])(
  'does not put %s into the address the provider sends the person back to',
  async (redirect) => {
    const { session } = await atTheGate();
    server.signInWithOtp.mockResolvedValue({ error: null });
    await session.signInWithMagicLink('person@example.com', redirect, 'number');
    await session.signInWithGoogle(redirect, false, 'number');
    for (const to of [
      server.signInWithOtp.mock.lastCall![0].options.emailRedirectTo,
      server.signInWithOAuth.mock.lastCall![0].options.redirectTo,
    ])
      expect(to).toBe(`${location.origin}/auth/callback?reset=number`);
  },
);
