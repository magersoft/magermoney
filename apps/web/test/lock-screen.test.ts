import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createApp,
  defineComponent,
  effectScope,
  h,
  nextTick,
  ref,
  watch,
  type App,
  type Component,
} from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter, onBeforeRouteLeave, type Router } from 'vue-router';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises } from '@vue/test-utils';
import { MoneyInput, Sheet, SheetContent, SheetTitle, useToast } from '@magermoney/ui';
import { PRIVACY_KEY, type PrivacyRecord } from '@/shared/privacy';
import { TELL_AFTER } from '@/shared/api/read-time';
import { useWriteWait } from '@/shared/api/use-write-wait';
import { usePageTitle } from '@/shared/layout/page-bar';
import { privacyDevice } from './fixtures/privacy-tab';
import { testBinding } from './fixtures/privacy';
import { cur, profile } from './fixtures/income-mount';
import ru from '../src/locales/ru.json';

/**
 * TASK-120: with a PIN, nothing of the account is in the document until it is
 * verified, and a form open behind the lock is still there afterwards. The app
 * is real from `App.vue` down, and so are the session store, the routing and
 * the page events; the SDK, the device's storage and the way to open are not.
 */

type Listener = (event: string, session: unknown) => void;
const device = vi.hoisted(() => ({
  session: null as { access_token: string; user: { id: string; email: string } } | null,
  listener: undefined as Listener | undefined,
}));
vi.mock('@/modules/auth/infrastructure/auth-client', () => ({
  createClient: () => ({
    auth: {
      getSession: async () => ({ data: { session: device.session }, error: null }),
      onAuthStateChange: (listener: Listener) => {
        device.listener = listener;
        return { data: { subscription: { unsubscribe: () => undefined } } };
      },
    },
  }),
}));

/** The file of the PIN module: gone while `missing`, as after a deploy or on a bad connection. */
const chunk = vi.hoisted(() => ({ missing: false }));
vi.mock('../src/shared/layout/lazy-component.js', async (actual) => {
  const real = await actual<typeof import('../src/shared/layout/lazy-component.js')>();
  const retryingImport: typeof real.retryingImport = (importer, name) => {
    const load = real.retryingImport(importer, name);
    return () => (chunk.missing ? Promise.reject(new TypeError('Failed to fetch')) : load());
  };
  return { ...real, retryingImport };
});
vi.mock('../src/shared/layout/start-wait.js', { spy: true });

const { default: AppRoot } = await import('../src/app/App.vue');
const { i18n } = await import('../src/app/i18n.js');
const { bindPrivacy } = await import('../src/app/privacy.js');
const { settleOpening } = await import('../src/shared/layout/start-wait.js');
const { startRouting } = await import('../src/app/start-routing.js');
const { createDeviceLock } = await import('../src/modules/device-lock/index.js');
const { UNLOCK_METHODS_KEY, useLockGate } = await import('../src/app/lock-gate.js');
const { useSession } = await import('../src/modules/auth/index.js');
const { BudgetFormPage } = await import('../src/modules/budgets/index.js');
const { API_KEY, OWNER_KEY } = await import('../src/shared/api/use-api.js');

const A = '99999999-9999-4999-8999-999999999999';
const B = '88888888-8888-4888-8888-888888888888';
const encode = (value: unknown) => btoa(JSON.stringify(value)).replace(/=+$/, '');
let issued = 0;
/** What the SDK reports; a refreshed token keeps the session's own id. */
function sessionOf(id: string, sessionId = `of-${id}`) {
  const claims = { sub: id, session_id: sessionId, exp: 4102444800, n: ++issued };
  return {
    access_token: ['x', encode(claims), 'x'].join('.'),
    user: { id, email: id === A ? 'anna@example.com' : 'boris@example.com' },
  };
}
const says = (event: string, session: typeof device.session) => {
  device.session = session;
  device.listener?.(event, session);
};

/** Everything a screen can put in front of a person, and in more places than the page. */
const mounted = vi.fn();
const saved = vi.fn();
/** A form's own "leave without saving?", which stays without an answer. */
const askToLeave = vi.fn(() => false);
const asksToLeave = ref(false);
const api = vi.fn<(path: string) => Promise<Response>>(async (path) =>
  Response.json(
    path === '/me' ? profile : path === '/me/currencies' ? [cur('EUR'), cur('USD')] : [],
  ),
);
const Screen = defineComponent({
  setup() {
    mounted();
    onBeforeRouteLeave(() => (asksToLeave.value ? askToLeave() : true));
    usePageTitle('Вклад Анны');
    const draft = ref('');
    const amount = ref('');
    const sheet = ref(false);
    const result = ref('');
    const note = ref('');
    return () => [
      h('h1', 'Вклад Анны'),
      h('canvas'),
      h('button', { id: 'open', onClick: () => (sheet.value = true) }, 'Записать'),
      h(
        'button',
        { id: 'save', onClick: async () => (result.value = `Сохранено ${await saved()}`) },
        'Сохранить',
      ),
      h('output', result.value),
      h('input', {
        id: 'note',
        value: note.value,
        onInput: (e: Event) => (note.value = (e.target as HTMLInputElement).value),
      }),
      h(
        Sheet,
        { open: sheet.value, 'onUpdate:open': (open: boolean) => (sheet.value = open) },
        () =>
          h(SheetContent, { 'aria-describedby': undefined }, () => [
            h(SheetTitle, () => 'Новый остаток'),
            h('input', {
              id: 'draft',
              value: draft.value,
              onInput: (e: Event) => (draft.value = (e.target as HTMLInputElement).value),
            }),
            h(MoneyInput, {
              modelValue: amount.value,
              scale: 2,
              locale: 'ru',
              'onUpdate:modelValue': (value: string) => (amount.value = value),
            }),
          ]),
      ),
    ];
  },
});

let app: App | undefined;
let store: ReturnType<typeof privacyDevice>;
let privacy: ReturnType<typeof bindPrivacy>;
let router: Router;

const pin = (owner: string, over: Partial<PrivacyRecord> = {}) =>
  store.rows.set(owner, {
    version: 1,
    owner,
    hidden: false,
    hideGeneration: 0,
    revision: 1,
    binding: testBinding(),
    ...over,
  });

interface Opening {
  at?: string;
  methods?: Component;
  takeResetId?: () => string | undefined;
}
async function open({ at = '/accounts', methods, takeResetId }: Opening = {}) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const session = useSession();
  const history = createMemoryHistory();
  history.replace(at);
  const page = (path: string, name: string) => ({ path, name, component: Screen });
  router = createRouter({
    history,
    routes: [
      page('/', 'home'),
      page('/accounts', 'accounts'),
      page('/settings', 'settings'),
      page('/plan', 'plan'),
      page('/goals', 'goals'),
      { path: '/gone', component: () => Promise.reject(new Error('gone')) },
      { path: '/plan/budgets/new', name: 'budget-new', component: BudgetFormPage },
      {
        path: '/sign-in',
        name: 'sign-in',
        component: { render: () => h('p', 'sign-in') },
        meta: { public: true },
      },
    ],
  });
  app = createApp(AppRoot);
  app.use(pinia).use(i18n).use(VueQueryPlugin, { queryClient: new QueryClient() });
  app.provide(API_KEY, { fetch: api });
  app.provide(OWNER_KEY, () => session.user.value?.id ?? null);
  privacy = bindPrivacy(session, store.storage);
  app.provide(PRIVACY_KEY, privacy);
  if (methods) app.provide(UNLOCK_METHODS_KEY, methods);
  const routing = startRouting(app, router, session, privacy.closed, takeResetId);
  // As `main.ts` does: the app is mounted whether or not the first screen came.
  await (at === '/gone' ? routing.catch(() => undefined) : routing);
  const host = document.createElement('div');
  host.id = 'app';
  document.body.append(host);
  app.mount(host);
  await settle();
}

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector);
const settle = async () => {
  for (let i = 0; i < 4; i++) await flushPromises();
};
const unlock = async () => {
  expect(await privacy.unlock(async () => true)).toBe(true);
  await settle();
};
/** The page is hidden or shown the way a browser says it. */
function turn(state: 'hidden' | 'visible') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}

/** Nothing of the account is left anywhere a person, a reader or a focus could find it. */
function expectClosed() {
  expect(document.documentElement.outerHTML).not.toMatch(/Анн|Записать|Новый остаток|anna@/);
  expect(document.title).toBe('Magermoney');
  expect($('canvas')).toBeNull();
  expect($('[data-sonner-toaster], [role="dialog"], nav, #draft')).toBeNull();
  const focused = document.activeElement;
  expect(focused === document.body || focused?.closest('[data-slot="lock-screen"]')).toBeTruthy();
}
async function typeDraft() {
  $('#open')!.click();
  await settle();
  const input = $<HTMLInputElement>('#draft')!;
  input.value = 'черновик Анны';
  input.dispatchEvent(new Event('input'));
  input.focus();
  input.setSelectionRange(3, 5);
  await settle();
}
/** A real form with a category picked: leaving it asks, through a guard of its own on the router. */
async function fillForm() {
  await vi.waitFor(() => expect($('[data-testid="budget-chip-groceries"]')).not.toBeNull());
  $('[data-testid="budget-chip-groceries"]')!.click();
  await settle();
  budgetIsThere();
}
const budgetIsThere = () => {
  expect($<HTMLInputElement>('[data-testid="budget-name"] input')?.value).toBe('Продукты');
  expect($('[data-testid="budget-chip-groceries"]')?.getAttribute('aria-pressed')).toBe('true');
};
const draftIsBack = () => {
  const input = $<HTMLInputElement>('#draft')!;
  expect(input.value).toBe('черновик Анны');
  expect(document.activeElement).toBe(input);
  expect([input.selectionStart, input.selectionEnd]).toEqual([3, 5]);
};

beforeEach(() => {
  store = privacyDevice();
  device.session = sessionOf(A);
  mounted.mockClear();
  api.mockClear();
  askToLeave.mockClear();
  asksToLeave.value = false;
  chunk.missing = false;
  turn('visible');
});
afterEach(async () => {
  app?.unmount();
  privacy.dispose();
  app = undefined;
  useToast().toast.dismiss();
  await settle();
  document.body.innerHTML = '';
  document.body.removeAttribute('style');
  vi.useRealTimers();
});

describe('a cold start', () => {
  it('builds nothing of the account until the PIN is checked, and then the screen asked for', async () => {
    pin(A);
    await open({ at: '/settings' });
    expectClosed();
    // Nothing under the account's root exists, a first-run setup included: it asks for no profile.
    expect(mounted).not.toHaveBeenCalled();
    expect(api).not.toHaveBeenCalled();
    expect($('[data-slot="lock-screen"] h1')?.textContent).toBe(ru.lock.title);

    await unlock();
    expect(router.currentRoute.value.path).toBe('/settings');
    expect(mounted).toHaveBeenCalledOnce();
    expect(api.mock.calls.map(([path]) => path)).toContain('/me');
    expect($('[data-slot="lock-screen"]')).toBeNull();
    // The browser keeps every title in its history, where no lock covers it.
    expect(document.title).toBe('Magermoney');
    expect(document.activeElement?.textContent).toBe('Вклад Анны');
  });

  it('says nothing of a lock until it is known that there is one', async () => {
    let answer!: (row: unknown) => void;
    vi.spyOn(store.storage, 'get').mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await open();
    expectClosed();
    expect(document.body.textContent?.trim()).toBe('');

    answer(undefined);
    await settle();
    expect($('canvas')).not.toBeNull();
    // A cold start without a lock is a page load, and the browser starts it at the top.
    expect(document.activeElement).toBe(document.body);
  });

  it('tells nothing about whose the data is or whether there is any', async () => {
    pin(A);
    await open();
    expect($('[data-slot="lock-screen"]')!.textContent).not.toMatch(/\d|@|запис/i);
  });
});

describe('the opening of the app', () => {
  it.each(['/settings', '/sign-in'])('is over once %s is on the page', async (at) => {
    if (at === '/sign-in') device.session = null;
    vi.mocked(settleOpening).mockClear();
    await open({ at });
    expect(router.currentRoute.value.path).toBe(at);
    expect(settleOpening).toHaveBeenCalled();
  });

  it('goes on behind the lock, which ends it itself', async () => {
    pin(A);
    vi.mocked(settleOpening).mockClear();
    await open({ at: '/settings' });
    expect(settleOpening).not.toHaveBeenCalled();
    await unlock();
    expect(settleOpening).toHaveBeenCalled();
  });
});

describe('a warm lock', () => {
  const ways: [string, () => void | Promise<void>][] = [
    ['the page is hidden', () => turn('hidden')],
    [
      'the page goes to the back-forward cache',
      () => void window.dispatchEvent(new Event('pagehide')),
    ],
    ['the person locks it by hand', () => void privacy.lockNow()],
    ['the lock changes in another tab', () => privacy.receive({ owner: A, kind: 'lock' })],
  ];
  it.each(ways)(
    'takes the account off the page at once when %s, with a sheet open',
    async (_, act) => {
      pin(A);
      await open();
      await unlock();
      await typeDraft();
      expect(document.body.textContent).toContain('Новый остаток');

      await act();
      // One microtask turn, before anything can be drawn: no reading, no animation.
      await nextTick();
      expectClosed();
    },
  );

  it.each(ways)('gives the draft, the sheet and the focus back after %s', async (_, act) => {
    pin(A);
    await open();
    await unlock();
    await typeDraft();
    await act();
    await settle();
    turn('visible');
    window.dispatchEvent(new Event('pageshow'));
    await settle();
    if (privacy.locked.value) await unlock();

    draftIsBack();
    expect(mounted).toHaveBeenCalledOnce();
  });

  it.each(ways)(
    'gives the amount field back after %s, unless amounts were hidden',
    async (_, act) => {
      pin(A);
      await open();
      await unlock();
      $('#open')!.click();
      await settle();
      // Amounts are masked while the lock is shut, and a masked field is another element.
      const field = () => $<HTMLInputElement>('[data-slot="money-input"]');
      const before = field()!;
      before.value = '5512';
      before.dispatchEvent(new Event('input'));
      before.focus();
      before.setSelectionRange(1, 3);
      const back = async () => {
        await settle();
        turn('visible');
        window.dispatchEvent(new Event('pageshow'));
        await settle();
        if (privacy.locked.value) await unlock();
      };
      await act();
      await back();
      expect(field()).toBe(before);
      expect(document.activeElement).toBe(before);
      expect([before.value, before.selectionStart, before.selectionEnd]).toEqual(['5512', 1, 3]);

      await act();
      pin(A, { hidden: true, hideGeneration: 1 });
      await back();
      expect(field()).toBeNull();
      expect(document.documentElement.outerHTML).not.toContain('5512');
    },
  );

  it('keeps the sheet when the person presses Escape or taps on the lock screen', async () => {
    pin(A);
    await open();
    await unlock();
    await typeDraft();
    await privacy.lockNow();
    await settle();
    const screen = $('[data-slot="lock-screen"]')!;
    // An open sheet switches the pointer off for the rest of the page. The lock is not the rest.
    expect(screen.className).toContain('pointer-events-auto!');
    const escape = () => new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
    // It covers the whole page, so only a key can still land on the body.
    document.body.dispatchEvent(escape());
    await settle();
    for (const event of [
      escape(),
      new PointerEvent('pointerdown', { bubbles: true }),
      new FocusEvent('focusin', { bubbles: true }),
    ]) {
      screen.firstElementChild!.dispatchEvent(event);
      await settle();
    }
    await unlock();
    draftIsBack();
  });

  it('closes on time, although the page was asleep, and an answer that was late does not open it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] });
    const wait = async (ms: number) => {
      await vi.advanceTimersByTimeAsync(ms);
    };
    pin(A);
    const opening = open();
    await wait(1);
    await opening;
    expect(await privacy.unlock(async () => true)).toBe(true);
    await wait(299_999);
    expect($('canvas')).not.toBeNull();
    await wait(1);
    expectClosed();

    expect(await privacy.unlock(async () => true)).toBe(true);
    await wait(0);
    turn('hidden');
    // Timers stood still with the page: only the clock moved.
    vi.setSystemTime(Date.now() + 60_000);
    let late!: (ok: boolean) => void;
    turn('visible');
    await wait(1);
    expectClosed();
    const checking = privacy.unlock(() => new Promise((resolve) => (late = resolve)));
    privacy.cancel();
    late(true);
    expect(await checking).toBe(false);
    await wait(1);
    expectClosed();
  });

  it('does not blink for a person without a PIN', async () => {
    await open();
    await typeDraft();
    const input = $('#draft');
    const seen = vi.fn();
    new MutationObserver((records) => records.forEach((r) => r.removedNodes.forEach(seen))).observe(
      document.body,
      { childList: true },
    );
    for (const act of [
      () => turn('hidden'),
      () => turn('visible'),
      () => window.dispatchEvent(new Event('focus')),
      () => window.dispatchEvent(new Event('pageshow')),
    ]) {
      act();
      await nextTick();
      expect($('#draft')).toBe(input);
      await settle();
    }
    expect(seen).not.toHaveBeenCalled();
    draftIsBack();
  });
});

describe('a window that stayed on screen', () => {
  const focus = () => void window.dispatchEvent(new Event('focus'));

  it('stays as it is when focus comes back to it, passing messages included', async () => {
    pin(A);
    await open();
    await unlock();
    await typeDraft();
    useToast().toast('Записали 734');
    await settle();
    const input = $('#draft');
    const reading = vi.spyOn(store.storage, 'get');
    focus();
    // The press that brought the person back lands right after the event.
    expect($('#draft')).toBe(input);
    await nextTick();
    expect($('#draft')).toBe(input);
    await settle();
    expect(reading).toHaveBeenCalled();
    draftIsBack();
    expect(document.body.textContent).toContain('Записали 734');
  });

  it('closes on focus for a lock changed in another tab that it never heard of', async () => {
    pin(A);
    await open();
    await unlock();
    pin(A, { revision: 2 });
    focus();
    await settle();
    expectClosed();
  });

  it('closes in the event itself once the idle limit has passed', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] });
    pin(A);
    const opening = open();
    await vi.advanceTimersByTimeAsync(1);
    await opening;
    expect(await privacy.unlock(async () => true)).toBe(true);
    // The computer slept: no timer ran and nothing said the page was hidden.
    vi.setSystemTime(Date.now() + 300_000);
    vi.spyOn(store.storage, 'get').mockReturnValue(new Promise(() => {}));
    focus();
    await nextTick();
    expectClosed();
  });
});

describe('what comes while the screen is closed', () => {
  it('leaves the lock to a reader when a question opens behind it, and shows the question afterwards', async () => {
    pin(A);
    await open({ at: '/plan' });
    await unlock();
    await router.push('/plan/budgets/new');
    await settle();
    await fillForm();
    await privacy.lockNow();
    await settle();
    router.back();
    await settle();
    expectClosed();
    const screen = $('[data-slot="lock-screen"]')!;
    expect(screen.closest('[aria-hidden="true"], [inert]')).toBeNull();
    expect(document.activeElement?.closest('[data-slot="lock-screen"]')).toBe(screen);

    await unlock();
    const question = $('[role="alertdialog"]')!;
    expect(question.closest('[aria-hidden="true"]')).toBeNull();
    expect(question.contains(document.activeElement)).toBe(true);
    $('[data-testid="form-stay"]')!.click();
    await settle();
    expect(router.currentRoute.value.path).toBe('/plan/budgets/new');
    budgetIsThere();
  });

  it('gives the page its scroll and the field its cursor after a PIN', async () => {
    pin(A);
    await open();
    await unlock();
    const field = $<HTMLInputElement>('#note')!;
    field.value = 'записка';
    field.focus();
    field.setSelectionRange(2, 4);
    const scrolled = vi.spyOn(window, 'scrollY', 'get').mockReturnValue(400);
    const page = vi.fn();
    vi.spyOn(window, 'scrollTo').mockImplementation(((_x: number, y: number) =>
      page(y, $('canvas') !== null)) as typeof window.scrollTo);
    await privacy.lockNow();
    await settle();
    scrolled.mockRestore();
    await unlock();
    // A page that is not there yet has no height to scroll.
    expect(page.mock.calls).toEqual([[400, true]]);
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([2, 4]);
  });

  it('keeps the sheets off the page when it closes again before it was drawn', async () => {
    pin(A);
    await open();
    await unlock();
    await typeDraft();
    turn('hidden');
    await settle();
    const stop = watch(
      privacy.closed,
      (shut) => {
        if (shut) return;
        stop();
        turn('hidden');
      },
      { flush: 'sync' },
    );
    turn('visible');
    await settle();
    expectClosed();
    turn('visible');
    await settle();
    draftIsBack();
  });

  it('drops passing messages and keeps the one that waits to be read', async () => {
    pin(A);
    await open();
    await unlock();
    const { toast } = useToast();
    toast('Записали 734');
    toast('Прочитайте потом', { duration: Infinity });
    await settle();
    expect(document.body.textContent).toContain('Записали 734');
    await privacy.lockNow();
    toast('Ещё одно', { duration: Infinity });
    await settle();
    expect(document.body.textContent).not.toMatch(/Записали|Прочитайте|Ещё/);
    await new Promise((resolve) => setTimeout(resolve, 300));

    await unlock();
    await vi.waitFor(() => expect(document.body.textContent).toContain('Прочитайте потом'));
    expect(document.body.textContent).toContain('Ещё одно');
    expect(document.body.textContent).not.toContain('Записали 734');
  });

  /** Every message that is in the document at some point from now on, however short. */
  function watchMessages() {
    const met = new Set<string>();
    const look = () => {
      for (const one of document.querySelectorAll('[data-sonner-toast]'))
        met.add(one.textContent ?? '');
    };
    const observer = new MutationObserver(look);
    observer.observe(document, { subtree: true, childList: true, characterData: true });
    look();
    return async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
      look();
      observer.disconnect();
      return [...met];
    };
  }
  const messages = () =>
    [...document.querySelectorAll('[data-sonner-toast]')].map((one) => one.textContent);

  it.each([
    ['with a PIN typed at once', async () => void (await privacy.lockNow()), unlock],
    ['with the page hidden for a moment', () => turn('hidden'), () => turn('visible')],
  ])('brings no passing message back %s', async (_how, shut, back) => {
    pin(A);
    await open();
    await unlock();
    const { toast } = useToast();
    const over = vi.fn();
    toast('Записали 734', { onDismiss: over });
    const leaving = toast('Удалили 12');
    await settle();
    expect(messages()).toHaveLength(2);
    // On its way out when the screen closes: it must not finish leaving on the page that is back.
    toast.dismiss(leaving);
    await shut();
    const met = watchMessages();
    await back();
    toast('Новое');
    expect(await met()).toEqual(['Новое']);
    expect(over).toHaveBeenCalledOnce();
  });

  it('leaves the message that waits in its place, whatever goes beside it', async () => {
    pin(A);
    await open();
    await unlock();
    const { toast } = useToast();
    toast('Прочитайте потом', { duration: Infinity });
    await settle();
    const before = $('[data-sonner-toast]');
    await privacy.lockNow();
    await unlock();
    // The very same one: not drawn, slid in or read out again.
    expect($('[data-sonner-toast]')).toBe(before);

    toast('Записали 734');
    await settle();
    await privacy.lockNow();
    const met = watchMessages();
    await unlock();
    expect(messages()).toEqual(['Прочитайте потом']);
    expect(await met()).toEqual(['Прочитайте потом']);
    expect(messages()).toEqual(['Прочитайте потом']);
  });

  it('does not bring back a waiting message that was over behind the lock', async () => {
    pin(A);
    await open();
    await unlock();
    const { toast } = useToast();
    const over = toast('Ждём ответа', { duration: Infinity });
    toast('Прочитайте потом', { duration: Infinity });
    await settle();
    await privacy.lockNow();
    await settle();
    toast.dismiss(over);
    const met = watchMessages();
    await unlock();
    expect(await met()).toEqual(['Прочитайте потом']);
  });

  it('goes on telling of a save without an answer, however soon the lock opens', async () => {
    pin(A);
    await open();
    await unlock();
    vi.useFakeTimers();
    const wait = effectScope();
    wait.run(() => useWriteWait().begin());
    await vi.advanceTimersByTimeAsync(TELL_AFTER + 1000);
    vi.useRealTimers();
    await settle();
    const told = () => messages().filter((one) => one?.startsWith(ru.write.waitTitle));
    expect(told()).toHaveLength(1);

    // Frames are slow: the one that is told again must not leave with the one before it.
    const frame = vi
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((draw) => Number(setTimeout(() => draw(0), 60)));
    await privacy.lockNow();
    await settle();
    await unlock();
    // The frames the dismissed one needs to leave, and then some.
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(told()).toHaveLength(1);
    frame.mockRestore();
    wait.stop();
    await vi.waitFor(() => expect(told()).toEqual([]));
  });

  it.each([
    ['set', undefined, testBinding()],
    ['changed', testBinding(), testBinding()],
    ['taken off', testBinding(), null],
  ])('hands a form its result when the PIN is %s under it', async (_how, binding, next) => {
    const revision = 2;
    if (binding) pin(A, { binding });
    await open();
    if (binding) await unlock();
    let done!: (value: string) => void;
    saved.mockReturnValueOnce(new Promise((resolve) => (done = resolve)));
    $('#save')!.click();
    pin(A, { revision, binding: next });
    const reading = privacy.bindingChanged(A, revision);
    await nextTick();
    expectClosed();
    done('да');
    await reading;
    await settle();
    if (next) {
      expectClosed();
      await unlock();
    }
    expect($('output')?.textContent).toBe('Сохранено да');
    expect(mounted).toHaveBeenCalledOnce();
  });

  it('stays closed with a way to retry when the PIN was set and cannot be read back', async () => {
    // "Forgot PIN" has its place here too (TASK-121): the same component, told that the read failed.
    const Recovery = defineComponent({
      setup() {
        const { failed } = useLockGate();
        return () => h('p', { id: 'recovery' }, String(failed.value));
      },
    });
    await open({ methods: Recovery });
    await typeDraft();
    const get = vi.spyOn(store.storage, 'get').mockRejectedValue(new Error('disk'));
    pin(A, { revision: 2 });
    await privacy.bindingChanged(A, 2);
    await settle();
    expect([privacy.covered.value, privacy.failed.value, privacy.enabled.value]).toEqual([
      true,
      true,
      false,
    ]);
    expectClosed();
    const retry = () =>
      [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Повторить'))!;
    expect($('[role="alert"]')?.textContent).toContain(ru.privacyUnavailable.title);
    expect($('#recovery')?.textContent).toBe('true');
    retry().click();
    await settle();
    expectClosed();

    get.mockRestore();
    retry().click();
    await settle();
    expectClosed();
    expect($('[role="alert"]')).toBeNull();
    await unlock();
    draftIsBack();
  });
});

describe('the session under a closed screen', () => {
  it.each(['without a PIN', 'open', 'closed', 'forgotten'])(
    'takes a half-filled budget to sign-in when it ends: %s',
    async (how) => {
      if (how !== 'without a PIN') pin(A);
      const ids = how === 'forgotten' ? ['intent'] : [];
      await open({ at: '/plan/budgets/new', takeResetId: () => ids.pop() });
      if (how !== 'without a PIN') await unlock();
      await fillForm();
      if (how === 'closed' || how === 'forgotten') await privacy.lockNow();
      await settle();
      says('SIGNED_OUT', null);
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('sign-in'));
      await settle();
      expect(document.body.textContent).toContain('sign-in');
      expect($('[role="alertdialog"]')).toBeNull();
      expect(router.currentRoute.value.query).toEqual({
        redirect: '/plan/budgets/new',
        ...(how === 'forgotten' && { reset: 'intent' }),
      });
    },
  );

  it('stays open through a token refresh and closes for a new sign-in of the same person', async () => {
    pin(A);
    await open();
    await unlock();
    await typeDraft();
    says('TOKEN_REFRESHED', sessionOf(A));
    await settle();
    draftIsBack();
    says('SIGNED_IN', sessionOf(A, 'another'));
    await nextTick();
    expectClosed();
  });

  it.each(['closed', 'open'])(
    'goes to sign-in when it lapses %s, without asking about the draft, and comes back to the lock',
    async (how) => {
      pin(A);
      await open({ at: '/settings' });
      await unlock();
      await typeDraft();
      if (how === 'closed') await privacy.lockNow();
      asksToLeave.value = true;
      says('SIGNED_OUT', null);
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('sign-in'));
      await settle();
      expect(document.body.textContent).toContain('sign-in');
      expect(router.currentRoute.value.query.redirect).toBe('/settings');
      expect(askToLeave).not.toHaveBeenCalled();

      says('SIGNED_IN', sessionOf(A, 'another'));
      await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/settings'));
      await settle();
      expectClosed();
      await unlock();
      // The draft went with the session (ADR 0015).
      expect($('#draft')).toBeNull();
      expect(mounted).toHaveBeenCalledTimes(2);
    },
  );

  /* A real form's question, asked and not answered: it is on the router, and it is a dialog over the page. */
  describe.each(['open', 'closed'])('with «leave without saving?» unanswered, %s', (how) => {
    const ask = async () => {
      pin(A);
      await open({ at: '/plan' });
      await unlock();
      await router.push('/plan/budgets/new');
      await settle();
      await fillForm();
      router.back();
      await settle();
      expect($('[data-testid="form-stay"]')).not.toBeNull();
      if (how === 'closed') await privacy.lockNow();
      await settle();
    };
    const nothingLeft = () => {
      expect($('[role="alertdialog"]')).toBeNull();
      expect($('[data-testid="budget-chip-groceries"]')).toBeNull();
      expect(document.body.style.pointerEvents).not.toBe('none');
      expect($('#app')!.closest('[aria-hidden="true"], [inert]')).toBeNull();
      expect($('#app > [aria-hidden="true"], #app > [inert]')).toBeNull();
    };

    it('goes to sign-in when the session lapses, and the question goes too', async () => {
      await ask();
      says('SIGNED_OUT', null);
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('sign-in'));
      await settle();
      expect(document.body.textContent).toContain('sign-in');
      expect(router.currentRoute.value.query.redirect).toBe('/plan/budgets/new');
      nothingLeft();
    });

    it('does not ask the next person', async () => {
      await ask();
      says('SIGNED_IN', sessionOf(B));
      await vi.waitFor(() => expect($('canvas')).not.toBeNull());
      await settle();
      expect(router.currentRoute.value.path).toBe('/');
      nothingLeft();
      /* Nor does the guard of a form that is gone stand on the router. */
      await router.push('/goals');
      expect(router.currentRoute.value.path).toBe('/goals');
      nothingLeft();
    });
  });

  it('gives the next person their own lock and Home, and tells them only after it opens', async () => {
    pin(A);
    pin(B);
    await open({ at: '/settings' });
    await unlock();
    await typeDraft();
    await privacy.lockNow();
    says('SIGNED_IN', sessionOf(B));
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/'));
    await settle();
    expectClosed();
    expect(document.body.textContent).not.toContain('boris@');
    // Raised now, it would be over before anyone could read it.
    expect(useToast().toast.getToasts()).toEqual([]);

    await unlock();
    expect($('#draft')).toBeNull();
    expect(mounted).toHaveBeenCalledTimes(2);
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain('Теперь здесь аккаунт boris@example.com.'),
    );
  });

  it('opens at once for the next person without a PIN', async () => {
    pin(A);
    await open({ at: '/settings' });
    says('SIGNED_IN', sessionOf(B));
    await vi.waitFor(() => expect($('canvas')).not.toBeNull());
    expect(router.currentRoute.value.path).toBe('/');
  });
});

describe('the PIN module that did not load', () => {
  it('says so, tries again, and only offers a reload that would cost the draft', async () => {
    const reload = vi.fn();
    vi.stubGlobal('reloadApp', reload);
    chunk.missing = true;
    let lock: unknown;
    const Methods = defineComponent({
      setup() {
        const gate = useLockGate();
        return () => ((lock = gate.lock.value), h('i'));
      },
    });
    pin(A);
    await open({ methods: Methods });
    const alert = () => $('[data-slot="lock-screen"] [role="alert"]');
    expect(alert()?.textContent?.trim()).toBe(ru.lock.unavailable);
    expect($('[data-testid="lock-reload"]')).toBeNull();
    const retry = async () => {
      $('[data-testid="lock-retry"]')!.click();
      await settle();
    };
    await retry();
    expect(alert()?.textContent?.trim()).toBe(ru.lock.reloadHelps);
    expect(reload).not.toHaveBeenCalled();
    $('[data-testid="lock-reload"]')!.click();
    expect(reload).toHaveBeenCalledOnce();

    expect(lock).toBeNull();
    chunk.missing = false;
    await retry();
    expect(alert()).toBeNull();
    expect(lock).toBeTruthy();
  });
});

describe('a check that hangs', () => {
  /** Stands for the buttons of TASK-121: what they get, and what they show. */
  let started: ((ok: boolean) => void)[];
  let told: unknown[];
  const Methods = defineComponent({
    setup() {
      const gate = useLockGate();
      const press = async () =>
        told.push(
          await gate.attempt(() => privacy.unlock(() => new Promise((done) => started.push(done)))),
        );
      return () => h('button', { id: 'pin', disabled: gate.busy.value, onClick: press }, 'PIN');
    },
  });
  beforeEach(() => {
    started = [];
    told = [];
  });

  it('can be cancelled and tried again, and the late answer changes nothing', async () => {
    pin(A);
    await open({ methods: Methods });
    const press = async () => {
      $('#pin')!.click();
      await settle();
    };
    expect($('[data-testid="lock-cancel"]')).toBeNull();
    await press();
    expectClosed();
    expect($<HTMLButtonElement>('#pin')!.disabled).toBe(true);
    $('[data-testid="lock-cancel"]')!.click();
    await settle();
    expect($('[data-testid="lock-cancel"]')).toBeNull();

    await press();
    started[0]!(true);
    await settle();
    expectClosed();
    // The second check is still on, and the first one said nothing of its own.
    expect($('[data-testid="lock-cancel"]')).not.toBeNull();
    expect(told).toEqual([undefined]);

    started[1]!(true);
    await settle();
    expect(told).toEqual([undefined, true]);
    expect($('canvas')).not.toBeNull();
  });

  it('stays closed while the PIN check waits for a stalled IndexedDB, and opens with the next one', async () => {
    pin(A);
    const made: { lock?: ReturnType<typeof createDeviceLock> } = {};
    const Pin = defineComponent({
      setup() {
        const gate = useLockGate();
        const press = async () => told.push(await gate.attempt(() => made.lock!.unlock('135790')));
        return () => h('button', { id: 'pin', onClick: press }, 'PIN');
      },
    });
    // The PIN is set by the module itself, so the check below is the one people get.
    store.rows.clear();
    await open({ methods: Pin });
    const lock = (made.lock = createDeviceLock(privacy, store.storage));
    expect((await lock.enroll('135790', '135790')).isOk()).toBe(true);
    await settle();
    expectClosed();

    const waiting: (() => void)[] = [];
    const get = store.storage.get;
    const stalled = vi.spyOn(store.storage, 'get').mockImplementation(
      (owner) =>
        new Promise((resolve, reject) => {
          waiting.push(() => void get.call(store.storage, owner).then(resolve, reject));
        }),
    );
    $('#pin')!.click();
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    // Longer than any limit there is for reading the lock back (four seconds).
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    await vi.advanceTimersByTimeAsync(20_000);
    vi.useRealTimers();
    await settle();
    expectClosed();
    expect(told).toEqual([]);
    expect($('[data-slot="lock-screen"] [role="status"]')?.textContent).toContain(ru.lock.checking);
    $('[data-testid="lock-cancel"]')!.click();
    await settle();
    expect($('[role="status"]')).toBeNull();

    stalled.mockRestore();
    $('#pin')!.click();
    // The first answer arrives in the middle of the second check, and is about nothing.
    waiting.forEach((answer) => answer());
    await vi.waitFor(() => expect($('canvas')).not.toBeNull());
    expect(told).toHaveLength(2);
    expect(told.filter((answer) => answer !== undefined)).toHaveLength(1);

    // Late once more, now over an open screen: it neither closes nor opens anything.
    await privacy.lockNow();
    await settle();
    expectClosed();
  });

  it('stays closed when the answer comes after the cancel and nobody asks again', async () => {
    pin(A);
    await open({ methods: Methods });
    $('#pin')!.click();
    await settle();
    $('[data-testid="lock-cancel"]')!.click();
    started[0]!(true);
    await settle();
    expectClosed();
    expect(told).toEqual([undefined]);
  });

  it('leaves the focus where the PIN is typed when the app moves behind the lock', async () => {
    pin(A);
    await open({ methods: Methods });
    $('#pin')!.focus();
    await router.push('/goals');
    await settle();
    expect(document.activeElement).toBe($('#pin'));
  });

  it('keeps the same buttons while the lock is read again', async () => {
    pin(A);
    await open({ methods: Methods });
    const before = $('#pin');
    turn('hidden');
    await settle();
    turn('visible');
    await nextTick();
    expect($('#pin')).toBe(before);
    await settle();
    expect($('#pin')).toBe(before);
  });
});

describe('the page’s own word about a slow start', () => {
  const note = () => document.getElementById('slow-start');
  beforeEach(() => {
    const el = document.createElement('div');
    el.id = 'slow-start';
    document.body.append(el);
  });
  afterEach(() => note()?.remove());

  it('stays until the device has said whether there is a lock, then gives way to the screen', async () => {
    let answer!: () => void;
    const { get } = store.storage;
    store.storage.get = async (owner) => {
      await new Promise<void>((resolve) => (answer = resolve));
      return get(owner);
    };
    await open();
    expect($('h1')).toBeNull();
    expect(note()).not.toBeNull();
    answer();
    await vi.waitFor(() => expect($('h1')).not.toBeNull());
    expect(note()).toBeNull();
  });

  it('gives way to the closed screen', async () => {
    pin(A);
    await open();
    expect($('[data-slot="lock-screen"] h1')).not.toBeNull();
    expect(note()).toBeNull();
  });

  it('stays when the first screen did not come at all, until there is one', async () => {
    await open({ at: '/gone' });
    expect(note()).not.toBeNull();
    await router.push('/plan');
    await settle();
    expect(note()).toBeNull();
  });

  it('gives way to sign-in', async () => {
    device.session = null;
    await open();
    expect(document.body.textContent).toContain('sign-in');
    expect(note()).toBeNull();
  });
});
