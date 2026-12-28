import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, type App } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter, RouterView, useRoute, type Router } from 'vue-router';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import type { AuthChangeEvent } from '@supabase/supabase-js';

/**
 * TASK-081, ADR 0015: the session ends while a screen is open and the
 * connection is up. Here it ends the way it usually does: the person saves a
 * form, the SDK asks the server for a fresh token on the way out, the server
 * refuses it, and the SDK says SIGNED_OUT as the request goes out with no
 * token and comes back 401.
 *
 * Everything the app wires is real — the session store, the routing, the cache
 * bound to the session, the registered writes, the form's own composable, the
 * sign-in screen. Only the auth SDK and the API are stand-ins.
 */

type Listener = (event: AuthChangeEvent, session: unknown) => void;
const auth = vi.hoisted(() => ({
  listener: undefined as ((event: string, session: unknown) => void) | undefined,
  session: null as unknown,
}));
vi.mock('@/modules/auth/infrastructure/auth-client', () => ({
  createClient: () => ({
    auth: {
      signOut: async () => ({ error: null }),
      getSession: async () => ({ data: { session: auth.session } }),
      onAuthStateChange: (listener: Listener) => {
        auth.listener = listener as (event: string, session: unknown) => void;
        return { data: { subscription: { unsubscribe: () => undefined } } };
      },
    },
  }),
}));

const { i18n } = await import('../src/app/i18n.js');
const { defaultQueryOptions } = await import('../src/app/query.js');
const { registerOfflineWrites } = await import('../src/app/offline-writes.js');
const { bindCacheToSession } = await import('../src/app/session-cache.js');
const { startRouting } = await import('../src/app/start-routing.js');
const { useSession, SignInPage } = await import('../src/modules/auth/index.js');
const { useRecordBalance } =
  await import('../src/modules/accounts/application/use-record-balance.js');
const { SessionMutationCache } = await import('../src/shared/api/session-hold.js');
const { API_KEY, OWNER_KEY } = await import('../src/shared/api/use-api.js');
const { unsavedWrites } = await import('../src/shared/api/unsaved-writes.js');
type ApiClient = import('../src/shared/api/client.js').ApiClient;

const OWNER = '99999999-9999-4999-8999-999999999999';
const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111';
const signedInAs = (id: string) => ({ user: { id, email: null }, access_token: 'token' });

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

/** A screen with a form on it, saving through the composable the balance sheet uses. */
const BalanceScreen = defineComponent({
  setup() {
    const route = useRoute();
    const { record, isPending } = useRecordBalance();
    const save = () => void record(String(route.params.id), { amount: '120' });
    return () =>
      h(
        'form',
        {
          'data-testid': 'balance-form',
          onSubmit: (e: Event) => {
            e.preventDefault();
            save();
          },
        },
        [h('button', { type: 'submit', 'data-testid': 'save', disabled: isPending.value }, 'Save')],
      );
  },
});

let app: App | undefined;
let host: HTMLElement | undefined;

beforeEach(() => {
  auth.session = signedInAs(OWNER);
  auth.listener = undefined;
});

afterEach(() => {
  app?.unmount();
  host?.remove();
  app = undefined;
});

interface Device {
  router: Router;
  qc: QueryClient;
  sent: (string | null)[];
}

/**
 * The app as `main.ts` composes it, opened on the account's screen. With
 * `sessionEndsOnSave`, the first write finds the session gone when it asks for
 * a token; everything after it carries one again.
 */
async function openOnAccount({
  sessionEndsOnSave,
}: {
  sessionEndsOnSave: boolean;
}): Promise<Device> {
  const pinia = createPinia();
  setActivePinia(pinia);
  const session = useSession();
  const ownerId = () => session.user.value?.id ?? null;

  let sessionEndsOnWrite = sessionEndsOnSave;
  const sent: (string | null)[] = [];
  const api: ApiClient = {
    fetch: vi.fn(async (_path: string, init?: RequestInit) => {
      if (init?.method !== 'POST') return json([]);
      if (sessionEndsOnWrite) {
        sessionEndsOnWrite = false;
        auth.session = null;
        auth.listener?.('SIGNED_OUT', null);
      }
      sent.push(new Headers(init.headers).get('idempotency-key'));
      return ownerId() === null
        ? json({ code: 'UNAUTHORIZED', message: 'Sign in required' }, 401)
        : json(entryDto, 201);
    }),
  };

  const qc = new QueryClient({
    defaultOptions: defaultQueryOptions,
    mutationCache: new SessionMutationCache(),
  });
  registerOfflineWrites(qc, api, ownerId);

  const history = createMemoryHistory();
  history.replace(`/accounts/${ACCOUNT_ID}`);
  const router = createRouter({
    history,
    routes: [
      { path: '/accounts/:id', name: 'account', component: BalanceScreen },
      { path: '/sign-in', name: 'sign-in', component: SignInPage, meta: { public: true } },
    ],
  });

  app = createApp(RouterView);
  app.use(pinia).use(i18n).use(VueQueryPlugin, { queryClient: qc });
  app.provide(API_KEY, api);
  app.provide(OWNER_KEY, ownerId);
  await Promise.all([
    startRouting(app, router, session),
    bindCacheToSession(qc, ownerId, Promise.resolve()),
  ]);
  host = document.createElement('div');
  document.body.append(host);
  app.mount(host);
  return { router, qc, sent };
}

const $ = (selector: string) => host?.querySelector<HTMLElement>(selector) ?? null;
const statuses = (qc: QueryClient) =>
  qc
    .getMutationCache()
    .getAll()
    .map((m) => ({ status: m.state.status, isPaused: m.state.isPaused }));

describe('a session that ends while a screen is open', () => {
  it('takes the person to sign-in, keeps the form’s write, and brings both back after sign-in', async () => {
    const { router, qc, sent } = await openOnAccount({ sessionEndsOnSave: true });
    expect(router.currentRoute.value.name).toBe('account');

    $('[data-testid="save"]')?.click();

    // Sign-in, at once, carrying the screen the person was on.
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('sign-in'));
    expect(router.currentRoute.value.query.redirect).toBe(`/accounts/${ACCOUNT_ID}`);
    // The form went with its screen: nothing is left spinning.
    await vi.waitFor(() => expect($('[data-testid="balance-form"]')).toBeNull());
    expect($('h1')?.textContent?.trim()).toBe('Войдите снова');

    // The write the form sent is held for the session, not failed, and the page says it waits.
    await vi.waitFor(() => expect(statuses(qc)).toEqual([{ status: 'pending', isPaused: true }]), {
      timeout: 3000,
    });
    expect(unsavedWrites(qc)).toEqual([]);
    await vi.waitFor(() =>
      expect($('[data-testid="parked"]')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
        '1 запись ждёт на этом устройстве. Войдите в тот же аккаунт, и мы её отправим.',
      ),
    );

    // The e-mailed link opens in another tab; this one hears the session come back.
    auth.session = signedInAs(OWNER);
    auth.listener?.('SIGNED_IN', auth.session);

    await vi.waitFor(() =>
      expect(router.currentRoute.value.fullPath).toBe(`/accounts/${ACCOUNT_ID}`),
    );
    await vi.waitFor(() => expect(statuses(qc)).toEqual([{ status: 'success', isPaused: false }]));
    // Sent again under its own key, so a first attempt that did land is answered, not written twice.
    expect(sent).toHaveLength(2);
    expect(sent[1]).toBe(sent[0]);
    // A fresh form on the screen the person came back to, ready to use.
    await vi.waitFor(() => expect($('[data-testid="save"]')).not.toBeNull());
    expect(($('[data-testid="save"]') as HTMLButtonElement).disabled).toBe(false);
  }, 10_000);

  it('leaves a person who stays signed in on their screen', async () => {
    // The positive control for the test above: the same save, with no lapse, goes nowhere.
    const device = await openOnAccount({ sessionEndsOnSave: false });
    $('[data-testid="save"]')?.click();

    await vi.waitFor(() => expect(device.sent).toHaveLength(1));
    await vi.waitFor(() =>
      expect(statuses(device.qc)).toEqual([{ status: 'success', isPaused: false }]),
    );
    expect(device.router.currentRoute.value.name).toBe('account');
    expect($('[data-testid="balance-form"]')).not.toBeNull();
  });
});
