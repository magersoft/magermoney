import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, ref, type App, type VNode } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';
import { QueryClient, VueQueryPlugin, onlineManager } from '@tanstack/vue-query';
import { flushPromises } from '@vue/test-utils';
import { useToast } from '@magermoney/ui';
import { PRIVACY_KEY } from '@/shared/privacy';
import { privacyDevice } from './fixtures/privacy-tab';

/**
 * TASK-086, ADR 0017: a tab learns that someone else is signed in on the
 * device without ever seeing nobody signed in. A frozen tab wakes to the SDK
 * saying SIGNED_IN for B, or reads B's token on its next request (ADR 0014).
 * The cache is claimed for B at once (ADR 0011), but a screen already open
 * kept A's answers in its observers, A's half-typed form, A's open sheet and
 * A's face in the corner. The whole app is built again for B on B's home.
 *
 * Everything the app wires is real — `App.vue`, the session store, the routing,
 * the cache bound to the session, the API client and the registered writes.
 * Only the auth SDK and the API are stand-ins.
 */

interface DeviceSession {
  access_token: string;
  user: { id: string; email: string };
}

/** The session store every tab on the device shares, and this tab's SDK listener. */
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
const { useAccounts, useRecordBalance } = await import('../src/modules/accounts/index.js');
const { createApiClient } = await import('../src/shared/api/client.js');
const { SessionMutationCache } = await import('../src/shared/api/session-hold.js');
const { unsavedWrites } = await import('../src/shared/api/unsaved-writes.js');
const { useRecorded } = await import('../src/shared/forms/index.js');
const { default: RecordBalanceSheet } =
  await import('../src/modules/accounts/ui/RecordBalanceSheet.vue');
const { default: ValuationSheet } = await import('../src/modules/assets/ui/ValuationSheet.vue');
const { API_KEY, OWNER_KEY } = await import('../src/shared/api/use-api.js');

const A = '99999999-9999-4999-8999-999999999999';
const B = '88888888-8888-4888-8888-888888888888';
const A_ACCOUNT = '11111111-1111-4111-8111-111111111111';
const B_ACCOUNT = '22222222-2222-4222-8222-222222222222';
const C = '77777777-7777-4777-8777-777777777777';

const base64url = (value: unknown) =>
  btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
/** Whose each token is, as the API would find out by checking its signature. */
const tokenOwner = new Map<string, string>();
let issued = 0;
/** A token shaped as Supabase issues them: a JWT whose subject is the user. */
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

let nextLocale = 'ru';
const profileOf = (id: string) => ({
  id,
  displayName: id === A ? 'Анна' : 'Борис',
  locale: id === B ? nextLocale : 'ru',
  defaultCurrency: 'USD',
  reportingCurrencies: ['USD', 'EUR'],
  onboardingCompletedAt: '2026-01-01T00:00:00.000Z',
  avatarEmoji: null,
  avatarColor: null,
});
const accountOf = (owner: string) => ({
  id: owner === A ? A_ACCOUNT : B_ACCOUNT,
  name: owner === A ? 'Вклад Анны' : 'Карта Бориса',
  bank: 'Bank',
  country: 'RU',
  currency: 'USD',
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
  balance: '100',
  balanceRecordedAt: null,
});
const entryOf = (accountId: string) => ({
  id: '44444444-4444-4444-8444-444444444444',
  accountId,
  amount: '250',
  recordedAt: '2026-09-11T00:00:00.000Z',
  origin: 'manual',
  transferId: null,
  inflowId: null,
  note: null,
});

/** Every request that reached the API, and whose token it carried. */
let requests: { method: string; path: string; as: string | null }[];
/** What the API says to the next write of a sheet, once the test lets it. */
let held: Promise<Response> | undefined;
/** The API, answering each request as the account its token names. */
const server = vi.fn(async (url: string, init: RequestInit = {}) => {
  if (!onlineManager.isOnline()) throw new TypeError('Failed to fetch');
  const bearer = new Headers(init.headers).get('authorization')?.replace(/^Bearer /, '');
  const as = bearer === undefined ? null : (tokenOwner.get(bearer) ?? 'forged');
  const method = init.method ?? 'GET';
  const path = new URL(url).pathname;
  requests.push({ method, path, as });
  if (as === null || as === 'forged')
    return json({ code: 'UNAUTHORIZED', message: 'Sign in required' }, 401);
  if (held && method === 'POST' && /\/(balances|valuations)$/.test(path)) return held;
  if (path === '/me') return json(profileOf(as));
  if (path === '/accounts') return json([accountOf(as)]);
  if (method === 'POST' && path.endsWith('/balances'))
    return json(entryOf(path.split('/')[2]!), 201);
  return json([]);
});

/**
 * A screen with everything a screen can hold of its person: answers from the
 * cache, a form whose draft the person typed, a sheet they opened, and a write
 * that waits on the device for a connection.
 */
/** What each screen built so far says once its write is answered, in the order they were built. */
const told: ReturnType<typeof useRecorded>[] = [];
/** A sheet of the app's own, on the screens built while it is set. */
let onScreen: (() => VNode) | undefined;
const AccountsScreen = defineComponent({
  setup() {
    const sheet = onScreen;
    told.push(useRecorded(() => undefined));
    const { accounts } = useAccounts();
    const { record } = useRecordBalance();
    const draft = ref('');
    const sheetOpen = ref(false);
    return () =>
      h('div', [
        h(
          'ul',
          { 'data-testid': 'list' },
          accounts.value.map((a) => h('li', `${a.name} · ${a.balance ?? ''}`)),
        ),
        h('input', {
          'data-testid': 'draft',
          value: draft.value,
          onInput: (e: Event) => (draft.value = (e.target as HTMLInputElement).value),
        }),
        h('button', { 'data-testid': 'open', onClick: () => (sheetOpen.value = true) }, 'open'),
        h(
          'button',
          {
            'data-testid': 'record',
            onClick: () => void record(accounts.value[0]!.id, { amount: '250' }),
          },
          'record',
        ),
        sheetOpen.value
          ? h('section', { 'data-testid': 'sheet' }, `Лист: ${accounts.value[0]?.name}`)
          : null,
        sheet?.(),
      ]);
  },
});

let app: App | undefined;
let host: HTMLElement | undefined;

beforeEach(() => {
  nextLocale = 'ru';
  held = undefined;
  onScreen = undefined;
  vi.stubGlobal('fetch', server);
  onlineManager.setOnline(true);
  requests = [];
  device.session = sessionOf(A);
  device.listener = undefined;
});

afterEach(() => {
  app?.unmount();
  host?.remove();
  document.body.innerHTML = '';
  app = undefined;
  onlineManager.setOnline(true);
  vi.unstubAllGlobals();
});

interface Tab {
  router: Router;
  qc: QueryClient;
}

/**
 * The app as `main.ts` composes it, opened on the accounts screen while A is
 * signed in. `slowToSignIn` holds any way to sign-in until it settles, as a
 * sign-in screen whose code is still on its way would.
 */
async function openAsA(slowToSignIn?: Promise<void>): Promise<Tab> {
  const pinia = createPinia();
  setActivePinia(pinia);
  const session = useSession();
  const ownerId = () => session.user.value?.id ?? null;
  const api = createApiClient('http://api.test', session.getAccessToken, ownerId);
  const qc = new QueryClient({
    defaultOptions: {
      ...defaultQueryOptions,
      mutations: { ...defaultQueryOptions.mutations, retryDelay: 0 },
    },
    mutationCache: new SessionMutationCache(),
  });
  registerOfflineWrites(qc, api, ownerId);

  const history = createMemoryHistory();
  history.replace('/accounts');
  const router = createRouter({
    history,
    routes: [
      { path: '/', name: 'home', component: AccountsScreen },
      { path: '/accounts', name: 'accounts', component: AccountsScreen },
      { path: '/settings', name: 'settings', component: AccountsScreen },
      // Linked from the shell's navigation.
      { path: '/plan', name: 'plan', component: { render: () => h('p', 'plan') } },
      { path: '/goals', name: 'goals', component: AccountsScreen },
      {
        path: '/sign-in',
        name: 'sign-in',
        component: { render: () => h('p', 'sign-in') },
        meta: { public: true },
      },
    ],
  });
  if (slowToSignIn)
    router.beforeEach(async (to) => void (to.name === 'sign-in' && (await slowToSignIn)));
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
  await vi.waitFor(() => expect(text('[data-testid="list"]')).toBe('Вклад Анны · 100'));
  await vi.waitFor(() => expect(text('[data-slot="profile-avatar"]')).toBe('А'));
  return { router, qc };
}

const $ = (selector: string) => document.body.querySelector<HTMLElement>(selector);
const text = (selector: string) => $(selector)?.textContent?.trim() ?? null;
const draft = () => ($('[data-testid="draft"]') as HTMLInputElement | null)?.value ?? null;
/** What the toast says after the switch, word for word. */
const SWITCHED_TO_B = 'Теперь здесь аккаунт boris@example.com. Экран прежнего аккаунта закрыли.';

/** A as the person left the screen: a draft typed, the sheet open. */
async function leaveScreenHalfDone() {
  const input = $('[data-testid="draft"]') as HTMLInputElement;
  input.value = 'черновик Анны';
  input.dispatchEvent(new Event('input'));
  $('[data-testid="open"]')?.click();
  await flushPromises();
  expect(text('[data-testid="sheet"]')).toBe('Лист: Вклад Анны');
}

/** Nothing of A anywhere in the page: not the answers, not the draft, not the face. */
function expectNothingOfA() {
  const page = document.body.textContent ?? '';
  expect(page).not.toContain('Анн');
  expect(page).not.toContain('anna@');
  expect(text('[data-slot="profile-avatar"]')).not.toBe('А');
}

describe('someone else signs in on the device while a screen is open', () => {
  it('builds the app again for them on their home, when the SDK says so', async () => {
    const { router } = await openAsA();
    await leaveScreenHalfDone();
    const before = requests.length;

    // The tab wakes; the SDK reads B's session from the shared store.
    device.session = sessionOf(B);
    device.listener?.('SIGNED_IN', device.session);

    await vi.waitFor(() => expect(text('[data-testid="list"]')).toBe('Карта Бориса · 100'));
    expect(router.currentRoute.value.name).toBe('home');
    await vi.waitFor(() => expect(text('[data-slot="profile-avatar"]')).toBe('Б'));
    expect(draft()).toBe('');
    expect($('[data-testid="sheet"]')).toBeNull();
    expectNothingOfA();
    // The screen changed by itself, so it says why.
    await vi.waitFor(() => expect(document.body.textContent).toContain(SWITCHED_TO_B));
    expect(document.body.textContent).not.toMatch(/могл[аи] не сохраниться/);
    // Whatever went out since went as B.
    expect(requests.slice(before).every((r) => r.as === B)).toBe(true);
  });

  it('does the same when the tab finds B’s token on its next request', async () => {
    const { router, qc } = await openAsA();
    await leaveScreenHalfDone();

    // The tab heard nothing; it reads B's token when it next asks.
    device.session = sessionOf(B);
    void qc.invalidateQueries();

    await vi.waitFor(() => expect(text('[data-testid="list"]')).toBe('Карта Бориса · 100'));
    expect(router.currentRoute.value.name).toBe('home');
    await vi.waitFor(() => expect(text('[data-slot="profile-avatar"]')).toBe('Б'));
    expect(draft()).toBe('');
    expect($('[data-testid="sheet"]')).toBeNull();
    expectNothingOfA();
    await vi.waitFor(() => expect(document.body.textContent).toContain(SWITCHED_TO_B));
  });

  it('leaves the screen alone when it is the same person with a fresh token', async () => {
    // The positive control: the same events, for A, change nothing on screen.
    const { router, qc } = await openAsA();
    await leaveScreenHalfDone();
    const before = requests.length;

    device.session = sessionOf(A);
    device.listener?.('TOKEN_REFRESHED', device.session);
    void qc.invalidateQueries();
    // The screen asked again, with the fresh token, and nothing took it away.
    await vi.waitFor(() =>
      expect(requests.slice(before)).toContainEqual({ method: 'GET', path: '/accounts', as: A }),
    );
    await flushPromises();

    expect(router.currentRoute.value.name).toBe('accounts');
    expect(draft()).toBe('черновик Анны');
    expect(text('[data-testid="sheet"]')).toBe('Лист: Вклад Анны');
    expect(text('[data-testid="list"]')).toBe('Вклад Анны · 100');
    expect(document.body.textContent).not.toContain('Теперь здесь');
  });
});

describe('a session that lapses and comes back as someone else', () => {
  it('never leaves the next person in the previous person’s app', async () => {
    let arrive!: () => void;
    const { router } = await openAsA(new Promise<void>((r) => (arrive = r)));
    await leaveScreenHalfDone();

    // A's session lapses; the tab sets off for sign-in, and is slow to get there.
    device.session = null;
    device.listener?.('SIGNED_OUT', null);
    await flushPromises();
    // B signs in on another tab before it does.
    device.session = sessionOf(B);
    device.listener?.('SIGNED_IN', device.session);
    await flushPromises();

    // B gets a fresh app on their home even before the slow sign-in finishes.
    expect(router.currentRoute.value.name).toBe('home');
    expect(draft()).toBe('');
    expect($('[data-testid="sheet"]')).toBeNull();
    await vi.waitFor(() => expect(text('[data-slot="profile-avatar"]')).toBe('Б'));
    expectNothingOfA();
    arrive();
    await flushPromises();
    expect(router.currentRoute.value.name).toBe('home');
    expectNothingOfA();
  });
});

describe('the messages A had on the screen', () => {
  it.each([
    ['at once', async () => {}],
    [
      'through a session that lapsed',
      async () => {
        device.session = null;
        device.listener?.('SIGNED_OUT', null);
        await flushPromises();
      },
    ],
  ])('are never in the document of B, who comes %s', async (_how, between) => {
    await openAsA();
    const { toast } = useToast();
    toast('Записано: Вклад Анны');
    toast('Ждём ответа о вкладе Анны', { duration: Infinity });
    await vi.waitFor(() =>
      expect(document.querySelectorAll('[data-sonner-toast]')).toHaveLength(2),
    );
    await between();
    device.session = sessionOf(B);
    device.listener?.('SIGNED_IN', device.session);
    // Microtasks only: no frame fits before the first look.
    for (let i = 0; i < 10; i++) await null;
    expect(document.body.textContent).not.toMatch(/Анн/);
    await vi.waitFor(() => expect(document.body.textContent).toContain('Карта Бориса'));
    expect(document.body.textContent).not.toMatch(/Анн/);
  });

  it('do not come for a write answered once B is here', async () => {
    told.length = 0;
    await openAsA();
    device.session = sessionOf(B);
    device.listener?.('SIGNED_IN', device.session);
    await vi.waitFor(() => expect(document.body.textContent).toContain('Карта Бориса'));
    told[0]!({ parked: false, what: () => 'Вклад Анны: 250' });
    told.at(-1)!({ parked: false, what: () => 'Карта Бориса: 12' });
    await vi.waitFor(() => expect(document.body.textContent).toContain('Карта Бориса: 12'));
    expectNothingOfA();
  });
});

describe('what came of a write of A', () => {
  const refused = (code: string, status = 422) => json({ code, message: 'no' }, status);
  const balance = () => h(RecordBalanceSheet, { open: true, accountId: A_ACCOUNT });
  const valuation = () =>
    h(ValuationSheet, { open: true, assetId: A_ACCOUNT, currency: 'USD', scale: 2 });
  const worth = { id: B_ACCOUNT, assetId: A_ACCOUNT, value: '250', valuedOn: '2026-09-11' };
  const cases = [
    {
      what: 'a refusal for want of money',
      sheet: balance,
      answer: () => refused('INSUFFICIENT_FUNDS'),
      here: 'На счёте не хватает денег',
      left: 'На счёте не хватает денег',
    },
    {
      what: 'a failure',
      sheet: balance,
      answer: () => refused('INTERNAL', 500),
      here: 'Не удалось записать',
      left: 'Остаток',
    },
    {
      what: 'a success',
      sheet: valuation,
      answer: () => json(worth, 201),
      here: 'Оценка записана',
      left: 'Оценка записана',
    },
  ];
  /** A has pressed «Save» and the server is slow. Returns what lets it answer. */
  async function pressed({ sheet, answer }: (typeof cases)[number]) {
    let letIt = () => {};
    onScreen = sheet;
    const tab = await openAsA();
    onScreen = undefined;
    held = new Promise((done) => (letIt = () => done(answer())));
    const amount = $('[data-slot="quick-action-amount"] input') as HTMLInputElement;
    amount.value = '250';
    amount.dispatchEvent(new Event('input', { bubbles: true }));
    await flushPromises();
    const before = requests.length;
    $('[data-slot="quick-action-confirm"]')!.click();
    await vi.waitFor(() =>
      expect(requests.slice(before).filter(({ method }) => method === 'POST')).toHaveLength(1),
    );
    return { ...tab, answered: letIt };
  }
  /** But for the one that says how many writes of A went, which is the only word of them for B. */
  const messages = () =>
    [...document.querySelectorAll('[data-sonner-toast]')]
      .map((one) => one.textContent ?? '')
      .filter((said) => !/^1 запись прежнего аккаунта могла не сохраниться/.test(said));

  it.each(cases)('is not told to B: $what', async (one) => {
    const { answered } = await pressed(one);
    device.session = sessionOf(B);
    device.listener?.('SIGNED_IN', device.session);
    await vi.waitFor(() => expect(messages()).toEqual([SWITCHED_TO_B]));
    answered();
    // Long enough for the toaster to draw what it was given.
    await new Promise((done) => setTimeout(done, 100));
    await flushPromises();
    expect(messages()).toEqual([SWITCHED_TO_B]);
  });

  it.each(cases)('is told to A where they wait for it: $what', async (one) => {
    const { answered } = await pressed(one);
    answered();
    await vi.waitFor(() => expect(messages()).toEqual([expect.stringContaining(one.here)]));
  });

  it.each(cases)('is told to A who has gone to another screen: $what', async (one) => {
    const { answered, router } = await pressed(one);
    await router.push('/plan');
    await flushPromises();
    answered();
    await vi.waitFor(() => expect(messages()).toEqual([expect.stringContaining(one.left)]));
    expect(messages()[0]).not.toContain('Попробуйте ещё раз');
  });
});

describe('a write A left waiting on the device', () => {
  it('is neither sent under B nor shown to B, and the switch says that it went', async () => {
    const { qc } = await openAsA();
    onlineManager.setOnline(false);
    $('[data-testid="record"]')?.click();
    // Parked, and the screen already shows it: the balance A typed.
    await vi.waitFor(() => expect(text('[data-testid="list"]')).toBe('Вклад Анны · 250'));
    expect(qc.getMutationCache().getAll()).toHaveLength(1);

    device.session = sessionOf(B);
    device.listener?.('SIGNED_IN', device.session);
    onlineManager.setOnline(true);

    await vi.waitFor(() => expect(text('[data-testid="list"]')).toBe('Карта Бориса · 100'));
    await flushPromises();
    // Whether B is new here is asked for B; it is not a write of anybody's.
    const writes = requests.filter((r) => r.method === 'POST' && r.path !== '/me/onboarding');
    expect(writes).toEqual([]);
    expect(qc.getMutationCache().getAll()).toEqual([]);
    expect(unsavedWrites(qc)).toEqual([]);
    expect(document.body.textContent).toContain(
      '1 запись прежнего аккаунта могла не сохраниться. Войдите в него и проверьте операции.',
    );
    expect(document.body.textContent).not.toContain('250');
    expectNothingOfA();
  });

  /** Every message about the previous person's writes now on the page. */
  const notices = () =>
    [...document.body.querySelectorAll('[data-sonner-toast]')]
      .map((toast) => toast.textContent ?? '')
      .filter((said) => /могл[аи] не сохраниться/.test(said));
  const become = async (id: string | null) => {
    device.session = id === null ? null : sessionOf(id);
    device.listener?.(id === null ? 'SIGNED_OUT' : 'SIGNED_IN', device.session);
    await flushPromises();
  };
  const parkOne = async (qc: QueryClient) => {
    const before = qc.getMutationCache().getAll().length;
    $('[data-testid="record"]')?.click();
    await vi.waitFor(() =>
      expect(
        qc
          .getMutationCache()
          .getAll()
          .filter((m) => m.state.isPaused),
      ).toHaveLength(before + 1),
    );
  };
  /** A's tab with two balances parked, taken by B while the network is away. */
  async function takenByB() {
    const { qc } = await openAsA();
    onlineManager.setOnline(false);
    await parkOne(qc);
    await parkOne(qc);
    onlineManager.setOnline(true);
    await become(B);
    await vi.waitFor(() => expect(notices()).toEqual([expect.stringMatching(/^2 записи/)]));
    await vi.waitFor(() => expect(text('[data-testid="list"]')).toBe('Карта Бориса · 100'));
    return qc;
  }

  it('reads both notices in the new profile language, including the dismiss button', async () => {
    nextLocale = 'en';
    const { qc } = await openAsA();
    onlineManager.setOnline(false);
    await parkOne(qc);
    onlineManager.setOnline(true);
    await become(B);
    await vi.waitFor(() => expect(document.documentElement.lang).toBe('en'));
    await vi.waitFor(() =>
      expect(document.querySelectorAll('[data-sonner-toast]')).toHaveLength(2),
    );
    const messages = [...document.querySelectorAll('[data-sonner-toast]')].map(
      (el) => el.textContent,
    );
    expect(messages.some((m) => m?.startsWith('Now signed in as'))).toBe(true);
    expect(
      messages.some(
        (m) => m?.startsWith('1 entry from the previous account') && m.endsWith('Close'),
      ),
    ).toBe(true);
  });

  it('is not told to a third person', async () => {
    await takenByB();
    await become(C);
    await vi.waitFor(() => expect(notices()).toEqual([]));
  });

  it('is not told on the sign-in screen between two people', async () => {
    await takenByB();
    await become(null);
    await vi.waitFor(() => expect(document.body.textContent).toContain('sign-in'));
    await vi.waitFor(() => expect(notices()).toEqual([]));
  });

  it('is not told to its person once they are back, and once each time after', async () => {
    const qc = await takenByB();
    await become(A);
    await vi.waitFor(() => expect(notices()).toEqual([]));
    await vi.waitFor(() => expect(text('[data-testid="list"]')).toBe('Вклад Анны · 100'));

    onlineManager.setOnline(false);
    await parkOne(qc);
    onlineManager.setOnline(true);
    await become(B);
    await vi.waitFor(() => expect(notices()).toEqual([expect.stringMatching(/^1 запись/)]));
  });

  it('tells of each change even when they follow at once', async () => {
    const qc = await takenByB();
    onlineManager.setOnline(false);
    await parkOne(qc);
    device.session = sessionOf(A);
    device.listener?.('SIGNED_IN', device.session);
    onlineManager.setOnline(true);
    await vi.waitFor(() => expect(notices()).toEqual([expect.stringMatching(/^1 запись/)]));
    // Past the time the message before it takes to leave.
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(notices()).toEqual([expect.stringMatching(/^1 запись/)]);
  });

  it('stays told after the messages that close by themselves have gone', async () => {
    await takenByB();
    expect(document.body.textContent).toContain(SWITCHED_TO_B);
    await vi.waitFor(() => expect(document.body.textContent).not.toContain(SWITCHED_TO_B), {
      timeout: 9000,
    });
    expect(notices()).toHaveLength(1);
  }, 12_000);
});
