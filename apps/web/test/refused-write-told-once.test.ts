import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, ref, type App } from 'vue';
import { DOMWrapper, flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter, RouterView, useRoute, type Router } from 'vue-router';
import { QueryClient, VueQueryPlugin, onlineManager } from '@tanstack/vue-query';
import type { AuthChangeEvent } from '@supabase/supabase-js';
import { said } from './fixtures/toasts.js';

/**
 * TASK-088, ADR 0010: a write the server refuses is told once. A write that
 * nobody waits for any more — parked with no connection, or held while the
 * session was gone, its sheet closed by then — is told in the list of unsaved
 * writes, and nowhere else. A write the person waits for in an open sheet is
 * told in that sheet, and not in the list.
 *
 * Everything the app wires is real — the session store, the routing, the cache
 * bound to the session, the registered writes, the watch on them, the balance
 * sheet itself. Only the auth SDK, the API and the toast are stand-ins.
 */

const { toast } = vi.hoisted(() => ({ toast: Object.assign(vi.fn(), { dismiss: vi.fn() }) }));
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast }) };
});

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
const { default: RecordBalanceSheet } =
  await import('../src/modules/accounts/ui/RecordBalanceSheet.vue');
const { RECORD_BALANCE_KEY } = await import('../src/modules/accounts/offline.js');
const { SessionMutationCache } = await import('../src/shared/api/session-hold.js');
const { API_KEY, OWNER_KEY } = await import('../src/shared/api/use-api.js');
const { unsavedWrites } = await import('../src/shared/api/unsaved-writes.js');
type ApiClient = import('../src/shared/api/client.js').ApiClient;

const OWNER = '99999999-9999-4999-8999-999999999999';
const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ACCOUNT = '33333333-3333-4333-8333-333333333333';
const signedInAs = (id: string) => ({ user: { id, email: null }, access_token: 'token' });

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const account = {
  id: ACCOUNT_ID,
  name: 'Alfa',
  bank: 'Alfa',
  country: 'RU',
  currency: 'RUB',
  kind: 'cash',
  cardType: null,
  isSpending: false,
  isPinned: false,
  cardLast4: null,
  cardNetwork: null,
  cardTier: null,
  cardExpires: null,
  colorway: null,
  note: null,
  sortOrder: 0,
  archivedAt: null,
  goalId: null,
  balance: '10',
  balanceRecordedAt: null,
};
const currencies = [
  {
    code: 'RUB',
    kind: 'fiat',
    scale: 2,
    symbol: null,
    nameRu: null,
    nameEn: null,
    icon: null,
    rateSource: 'open-er-api',
  },
];
const entryFor = (accountId: string) => ({
  id: '44444444-4444-4444-8444-444444444444',
  accountId,
  amount: '120',
  recordedAt: '2026-09-11T00:00:00.000Z',
  origin: 'manual',
  transferId: null,
  inflowId: null,
  note: null,
});
/** The account was deleted on another device while the balance waited. */
const gone = () => json({ code: 'NOT_FOUND', message: 'Account not found' }, 404);
const saved = (path: string) => json(entryFor(path.split('/')[2] ?? ''), 201);

/** What the sheet says when its own write is refused, and when it parks one. */
const FAILED = 'Не удалось записать. Попробуйте ещё раз.';
const PARKED = 'Сохранено на устройстве. Отправим, как только получится.';

/** The account's screen: the balance sheet, open until it closes itself, as the detail page holds it. */
const BalanceScreen = defineComponent({
  setup() {
    const route = useRoute();
    const open = ref(true);
    return () =>
      h(RecordBalanceSheet, {
        accountId: String(route.params.id),
        open: open.value,
        'onUpdate:open': (value: boolean) => {
          open.value = value;
        },
      });
  },
});

let app: App | undefined;
let host: HTMLElement | undefined;

beforeEach(() => {
  auth.session = signedInAs(OWNER);
  auth.listener = undefined;
  toast.mockClear();
});

afterEach(() => {
  app?.unmount();
  host?.remove();
  app = undefined;
  onlineManager.setOnline(true);
});

interface Write {
  path: string;
  key: string | null;
}

interface Device {
  router: Router;
  qc: QueryClient;
  writes: Write[];
}

/**
 * The app as `main.ts` composes it, opened on the account's screen with the
 * balance sheet up. Nothing gets through with no connection. With
 * `sessionEndsOnSave`, the first write finds the session gone as it goes out
 * and comes back 401; after that, `answer` says what the server does with
 * each write it accepts to look at.
 */
async function openOnAccount({
  sessionEndsOnSave = false,
  answer,
}: {
  sessionEndsOnSave?: boolean;
  answer: (write: Write) => Response | Promise<Response>;
}): Promise<Device> {
  const pinia = createPinia();
  setActivePinia(pinia);
  const session = useSession();
  const ownerId = () => session.user.value?.id ?? null;

  let sessionEndsOnWrite = sessionEndsOnSave;
  const writes: Write[] = [];
  const api: ApiClient = {
    fetch: vi.fn(async (path: string, init?: RequestInit) => {
      if (!onlineManager.isOnline()) throw new TypeError('Failed to fetch');
      if (init?.method !== 'POST') return json(path === '/me/currencies' ? currencies : [account]);
      if (sessionEndsOnWrite) {
        sessionEndsOnWrite = false;
        auth.session = null;
        auth.listener?.('SIGNED_OUT', null);
      }
      const write = { path, key: new Headers(init.headers).get('idempotency-key') };
      writes.push(write);
      if (ownerId() === null)
        return json({ code: 'UNAUTHORIZED', message: 'Sign in required' }, 401);
      return answer(write);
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
  // The sheet knows the account before anything is typed into it.
  await vi.waitFor(() =>
    expect(body().find('[data-testid="balance-before"]').text()).toContain('10,00'),
  );
  return { router, qc, writes };
}

const body = () => new DOMWrapper(document.body);
const sheet = () => body().find('[data-slot="quick-action-sheet"]');
async function saveBalance(amount: string): Promise<void> {
  await body().get('[data-slot="quick-action-amount"] input').setValue(amount);
  await body().get('[data-slot="quick-action-confirm"]').trigger('click');
}
const statuses = (qc: QueryClient) =>
  qc
    .getMutationCache()
    .getAll()
    .map((m) => ({ status: m.state.status, isPaused: m.state.isPaused }));
/** Whatever a promise still waiting on the refusal would do, it has done by now. */
const settle = async () => {
  await flushPromises();
  await new Promise((r) => setTimeout(r, 20));
  await flushPromises();
};
const told = () => said(toast);
/** A balance recorded a moment before on another account, ahead in the journal's queue. */
const recordAhead = (device: Device) =>
  void device.qc
    .getMutationCache()
    .build(device.qc, { mutationKey: RECORD_BALANCE_KEY })
    .execute({
      ownerId: OWNER,
      id: OTHER_ACCOUNT,
      input: { amount: '7' },
      idempotencyKey: '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
    })
    .catch(() => undefined);

describe('a write refused once nobody waits for it any more', () => {
  it('is told in the list of unsaved writes alone when the session ended as it was saved', async () => {
    const device = await openOnAccount({ sessionEndsOnSave: true, answer: gone });

    await saveBalance('120');

    // The session ended under the save: sign-in, and the sheet went with its screen.
    await vi.waitFor(() => expect(device.router.currentRoute.value.name).toBe('sign-in'));
    await vi.waitFor(() => expect(sheet().exists()).toBe(false));
    // The write is held for the session, not failed.
    await vi.waitFor(
      () => expect(statuses(device.qc)).toEqual([{ status: 'pending', isPaused: true }]),
      { timeout: 3000 },
    );
    expect(told()).toEqual([]);

    // The person signs in again; the write goes out under its own key and is refused.
    auth.session = signedInAs(OWNER);
    auth.listener?.('SIGNED_IN', auth.session);
    await vi.waitFor(() => expect(device.writes).toHaveLength(2));
    expect(device.writes[1]?.key).toBe(device.writes[0]?.key);
    await vi.waitFor(() =>
      expect(statuses(device.qc)).toEqual([{ status: 'error', isPaused: false }]),
    );
    await settle();

    expect(unsavedWrites(device.qc)).toEqual([
      expect.objectContaining({ status: 404, code: 'NOT_FOUND' }),
    ]);
    expect(told()).toEqual([]);
  }, 10_000);

  it('is told in the list alone when the session ended while it waited in the journal’s queue', async () => {
    const ahead = Promise.withResolvers<Response>();
    let aheadSent = 0;
    const device = await openOnAccount({
      answer: (write) => {
        if (!write.path.includes(OTHER_ACCOUNT)) return gone();
        aheadSent += 1;
        return aheadSent === 1 ? ahead.promise : saved(write.path);
      },
    });
    recordAhead(device);
    await vi.waitFor(() => expect(device.writes).toHaveLength(1));
    await saveBalance('120');
    await vi.waitFor(() =>
      expect(statuses(device.qc)).toEqual([
        { status: 'pending', isPaused: false },
        { status: 'pending', isPaused: true },
      ]),
    );

    // The session ends while the write ahead is on its way; it comes back 401.
    auth.session = null;
    auth.listener?.('SIGNED_OUT', null);
    ahead.resolve(json({ code: 'UNAUTHORIZED', message: 'Sign in required' }, 401));
    await vi.waitFor(() => expect(device.router.currentRoute.value.name).toBe('sign-in'));
    await vi.waitFor(() => expect(sheet().exists()).toBe(false));
    await vi.waitFor(
      () =>
        expect(statuses(device.qc)).toEqual([
          { status: 'pending', isPaused: true },
          { status: 'pending', isPaused: true },
        ]),
      { timeout: 3000 },
    );
    expect(told()).toEqual([]);

    auth.session = signedInAs(OWNER);
    auth.listener?.('SIGNED_IN', auth.session);
    await vi.waitFor(() =>
      expect(statuses(device.qc)).toEqual([
        { status: 'success', isPaused: false },
        { status: 'error', isPaused: false },
      ]),
    );
    await settle();

    expect(unsavedWrites(device.qc)).toEqual([
      expect.objectContaining({ status: 404, code: 'NOT_FOUND' }),
    ]);
    expect(told()).toEqual([]);
  }, 10_000);

  it('is told in the list alone when it was parked with no connection', async () => {
    const device = await openOnAccount({ answer: gone });

    onlineManager.setOnline(false);
    await saveBalance('120');

    // The sheet closed and said the write is kept on the device. The write
    // parks only after the retryer's back-off.
    await vi.waitFor(() => expect(sheet().exists()).toBe(false), { timeout: 3000 });
    expect(told()).toEqual([PARKED]);

    onlineManager.setOnline(true);
    await vi.waitFor(() => expect(device.writes).toHaveLength(1));
    await vi.waitFor(() =>
      expect(statuses(device.qc)).toEqual([{ status: 'error', isPaused: false }]),
    );
    await settle();

    expect(unsavedWrites(device.qc)).toEqual([
      expect.objectContaining({ status: 404, code: 'NOT_FOUND' }),
    ]);
    expect(told()).toEqual([PARKED]);
  }, 10_000);
});

describe('a write refused while the person waits for it in the open sheet', () => {
  it('is told in the sheet, and not in the list', async () => {
    const device = await openOnAccount({ answer: gone });

    await saveBalance('120');

    await vi.waitFor(() => expect(told()).toEqual([FAILED]));
    expect(sheet().exists()).toBe(true);
    await settle();
    expect(device.writes).toHaveLength(1);
    expect(unsavedWrites(device.qc)).toEqual([]);
  });

  it('is told in the sheet when it waited in the journal’s queue behind another write', async () => {
    const ahead = Promise.withResolvers<Response>();
    const device = await openOnAccount({
      answer: (write) => (write.path.includes(OTHER_ACCOUNT) ? ahead.promise : gone()),
    });
    recordAhead(device);
    await vi.waitFor(() => expect(device.writes).toHaveLength(1));

    await saveBalance('120');
    // Queued behind it with the connection up: paused, and waited for.
    await vi.waitFor(() =>
      expect(statuses(device.qc)).toEqual([
        { status: 'pending', isPaused: false },
        { status: 'pending', isPaused: true },
      ]),
    );
    expect(sheet().exists()).toBe(true);

    ahead.resolve(saved(`/accounts/${OTHER_ACCOUNT}/balances`));

    await vi.waitFor(() => expect(told()).toEqual([FAILED]));
    expect(sheet().exists()).toBe(true);
    await settle();
    expect(device.writes).toHaveLength(2);
    expect(unsavedWrites(device.qc)).toEqual([]);
  });
});
