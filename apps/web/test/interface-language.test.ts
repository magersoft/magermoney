import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick, type App } from 'vue';
import { useI18n } from 'vue-i18n';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import {
  QueryClient,
  VueQueryPlugin,
  dehydrate,
  hydrate,
  onlineManager,
  type DehydratedState,
} from '@tanstack/vue-query';
import { flushPromises } from '@vue/test-utils';
import { PRIVACY_KEY } from '@/shared/privacy';
import { privacyDevice } from './fixtures/privacy-tab';

/**
 * TASK-094: the interface language is the one the person picked in their
 * profile, on every screen, from the first frame — not only once they open
 * Settings. The profile is known before the network on a cold start: it comes
 * back with the persisted cache (ADR 0009, 0013), and the app is mounted only
 * after that.
 *
 * Everything the app wires is real — `App.vue`, the session store, the routing,
 * the cache bound to the session, the API client and the registered writes.
 * Only the auth SDK and the API are stand-ins.
 */

interface DeviceSession {
  access_token: string;
  user: { id: string; email: string };
}

const device = vi.hoisted(() => ({
  session: null as DeviceSession | null,
  listener: undefined as ((event: string, session: unknown) => void) | undefined,
}));
vi.mock('@/modules/auth/infrastructure/auth-client', () => ({
  createClient: () => ({
    auth: {
      signOut: async () => ({ error: null }),
      getSession: async () => ({ data: { session: device.session }, error: null }),
      onAuthStateChange: (listener: (event: string, session: unknown) => void) => {
        device.listener = listener;
        return { data: { subscription: { unsubscribe: () => undefined } } };
      },
    },
  }),
}));

const { default: AppRoot } = await import('../src/app/App.vue');
const { i18n } = await import('../src/app/i18n.js');
const { defaultQueryOptions } = await import('../src/app/query.js');
const { registerOfflineWrites } = await import('../src/app/offline-writes.js');
const { bindCacheToSession } = await import('../src/app/session-cache.js');
const { startRouting } = await import('../src/app/start-routing.js');
const { useSession } = await import('../src/modules/auth/index.js');
const { PROFILE_KEY } = await import('../src/modules/profile/offline.js');
const { CACHE_OWNER_KEY } = await import('../src/shared/api/cache-owner.js');
const { createApiClient } = await import('../src/shared/api/client.js');
const { SessionMutationCache } = await import('../src/shared/api/session-hold.js');
const { API_KEY, OWNER_KEY } = await import('../src/shared/api/use-api.js');

const A = '99999999-9999-4999-8999-999999999999';
const B = '88888888-8888-4888-8888-888888888888';
const DAY = 24 * 3_600_000;

type Locale = 'ru' | 'en';
/** The language each account picked in its profile, as the API stores it. */
let localeOf: Record<string, Locale>;

const base64url = (value: unknown) =>
  btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const tokenOwner = new Map<string, string>();
let issued = 0;
function sessionOf(userId: string): DeviceSession {
  issued += 1;
  const token = [
    base64url({ alg: 'HS256', typ: 'JWT' }),
    base64url({ sub: userId, role: 'authenticated', exp: 4102444800, n: issued }),
    'signature',
  ].join('.');
  tokenOwner.set(token, userId);
  const email = userId === A ? 'anna@example.com' : 'boris@example.com';
  return { access_token: token, user: { id: userId, email } };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const profileOf = (id: string) => ({
  id,
  displayName: id === A ? 'Анна' : 'Борис',
  locale: localeOf[id] ?? 'ru',
  defaultCurrency: 'USD',
  reportingCurrencies: ['USD', 'EUR'],
  onboardingCompletedAt: '2026-01-01T00:00:00.000Z',
  avatarEmoji: null,
  avatarColor: null,
});

const server = vi.fn(async (url: string, init: RequestInit = {}) => {
  if (!onlineManager.isOnline()) throw new TypeError('Failed to fetch');
  const bearer = new Headers(init.headers).get('authorization')?.replace(/^Bearer /, '');
  const as = bearer === undefined ? null : (tokenOwner.get(bearer) ?? null);
  if (as === null) return json({ code: 'UNAUTHORIZED', message: 'Sign in required' }, 401);
  if (new URL(url).pathname === '/me') return json(profileOf(as));
  return json([]);
});

/** A screen with words on it: what the person reads, in whatever language the app speaks. */
const Screen = defineComponent({
  setup() {
    const { t } = useI18n();
    return () => h('h1', { 'data-testid': 'screen' }, t('nav.accounts'));
  },
});

let app: App | undefined;
let host: HTMLElement | undefined;

beforeEach(() => {
  vi.stubGlobal('fetch', server);
  onlineManager.setOnline(true);
  localeOf = {};
  device.session = sessionOf(A);
  device.listener = undefined;
});

afterEach(async () => {
  app?.unmount();
  host?.remove();
  document.body.innerHTML = '';
  app = undefined;
  onlineManager.setOnline(true);
  vi.unstubAllGlobals();
  i18n.global.locale.value = 'ru';
  await nextTick();
});

/**
 * The app as `main.ts` composes it, opened on the accounts screen as A, on top
 * of `restored`: what the persister hands back from IndexedDB. Returns what the
 * screen said in the very frame it was mounted, before anything was awaited.
 */
async function open(restored?: DehydratedState): Promise<{ firstFrame: string | null }> {
  const pinia = createPinia();
  setActivePinia(pinia);
  const session = useSession();
  const ownerId = () => session.user.value?.id ?? null;
  const api = createApiClient('http://api.test', session.getAccessToken, ownerId);
  const qc = new QueryClient({
    defaultOptions: defaultQueryOptions,
    mutationCache: new SessionMutationCache(),
  });
  registerOfflineWrites(qc, api, ownerId);
  if (restored) hydrate(qc, restored);

  const history = createMemoryHistory();
  history.replace('/accounts');
  const router = createRouter({
    history,
    routes: [
      { path: '/', name: 'home', component: Screen },
      { path: '/accounts', name: 'accounts', component: Screen },
      { path: '/settings', name: 'settings', component: Screen },
      { path: '/plan', name: 'plan', component: Screen },
      { path: '/goals', name: 'goals', component: Screen },
      {
        path: '/sign-in',
        name: 'sign-in',
        component: { render: () => h('p', 'sign-in') },
        meta: { public: true },
      },
    ],
  });
  app = createApp(AppRoot);
  app.use(pinia).use(i18n).use(VueQueryPlugin, { queryClient: qc });
  app.provide(API_KEY, api);
  app.provide(OWNER_KEY, ownerId);
  app.provide(PRIVACY_KEY, await privacyDevice().tab('test'));
  await Promise.all([
    startRouting(app, router, session),
    bindCacheToSession(qc, ownerId, Promise.resolve()),
  ]);
  host = document.createElement('div');
  document.body.append(host);
  app.mount(host);
  return { firstFrame: text('[data-testid="screen"]') };
}

/** A's cache as the device kept it: claimed for A, with A's profile from yesterday. */
function cacheOfA(): DehydratedState {
  const kept = new QueryClient();
  kept.setQueryData(CACHE_OWNER_KEY, A);
  kept.setQueryData(PROFILE_KEY, profileOf(A), { updatedAt: Date.now() - DAY });
  return dehydrate(kept);
}

const text = (selector: string) =>
  document.body.querySelector(selector)?.textContent?.trim() ?? null;

describe('the interface language on a cold start', () => {
  it('is the profile’s from the first frame, with no connection and no visit to Settings', async () => {
    localeOf[A] = 'en';
    onlineManager.setOnline(false);

    const { firstFrame } = await open(cacheOfA());

    // Not Russian first and English a moment later: English in the frame the screen appears.
    expect(firstFrame).toBe('Accounts');
    expect(document.documentElement.lang).toBe('en');
    await flushPromises();
    expect(text('[data-testid="screen"]')).toBe('Accounts');
  });
});

describe('the interface language before the profile is known', () => {
  /*
   * A cache a week old is gone (ADR 0009), and with no connection the profile
   * cannot be asked for. The page load started in the language the device
   * remembers (`remembered-language.test.ts`); nothing moves it until the
   * profile says otherwise.
   */
  it('stays the one the page load started in, with no cached profile and no connection', async () => {
    i18n.global.locale.value = 'en';
    onlineManager.setOnline(false);

    const { firstFrame } = await open();

    expect(firstFrame).toBe('Accounts');
    await flushPromises();
    expect(text('[data-testid="screen"]')).toBe('Accounts');
    expect(document.documentElement.lang).toBe('en');
  });
});

describe('the interface language when another account takes the device', () => {
  it('becomes the new account’s, ADR 0017', async () => {
    localeOf[A] = 'en';
    localeOf[B] = 'ru';
    await open();
    await vi.waitFor(() => expect(text('[data-testid="screen"]')).toBe('Accounts'));

    // The tab wakes; the SDK reads B's session from the shared store.
    device.session = sessionOf(B);
    device.listener?.('SIGNED_IN', device.session);

    await vi.waitFor(() => expect(text('[data-testid="screen"]')).toBe('Счета'));
    expect(document.documentElement.lang).toBe('ru');
  });
});
