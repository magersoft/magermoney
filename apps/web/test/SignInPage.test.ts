import { afterEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { err, ok } from 'neverthrow';
import { createI18n } from 'vue-i18n';
import { createRouter, createMemoryHistory } from 'vue-router';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';
import { ruPlural } from '../src/app/i18n.js';
import { DEVICE_SAVE_KEY } from '../src/shared/api/device-save.js';
import { PARKED_OFFLINE } from '../src/shared/api/offline-write.js';
import { TELL_AFTER } from '../src/shared/api/read-time.js';
import { SessionMutationCache } from '../src/shared/api/session-hold.js';

const lapsed = vi.hoisted(() => ({ value: false }));
const signInWithMagicLink = vi.hoisted(() => vi.fn());
const signInWithGoogle = vi.hoisted(() => vi.fn());
vi.mock('@/modules/auth/application/use-session', () => ({
  useSession: () => ({
    user: ref(null),
    ready: ref(true),
    lapsed: ref(lapsed.value),
    signInWithGoogle,
    signInWithMagicLink,
    signOut: vi.fn(),
    getAccessToken: vi.fn(),
  }),
}));

const { PIN_RESET_KEY } = await import('../src/modules/auth/application/pin-reset');
const { default: SignInPage } = await import('../src/modules/auth/ui/SignInPage.vue');

const OWNER = '99999999-9999-4999-8999-999999999999';

/** The device's cache with nobody signed in: queue writes wait there for a session (ADR 0011). */
const signedOutClient = () =>
  new QueryClient({
    mutationCache: new SessionMutationCache().holdWhileSignedOut(() => false),
  });

/** A queue write the person made before the session ended, held on the device. */
const hold = (qc: QueryClient) =>
  void qc
    .getMutationCache()
    .build(qc, { ...PARKED_OFFLINE, mutationFn: () => Promise.resolve() })
    .execute({ ownerId: OWNER })
    .catch(() => undefined);

const mounted: { unmount(): void }[] = [];
afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount();
  lapsed.value = false;
});

async function mountSignInPage(
  locale: 'en' | 'ru' = 'en',
  qc = signedOutClient(),
  {
    attached = false,
    device = undefined as unknown,
    at = '/sign-in',
    reset = undefined as unknown,
  } = {},
) {
  const i18n = createI18n({
    legacy: false,
    locale,
    fallbackLocale: 'en',
    pluralRules: { ru: ruPlural },
    messages: { ru, en },
  });
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/sign-in', name: 'sign-in', component: SignInPage }],
  });
  router.push(at);
  await router.isReady();

  // In the document, where focus is real.
  const host = attached ? document.body.appendChild(document.createElement('div')) : undefined;
  const wrapper = mount(SignInPage, {
    attachTo: host,
    global: {
      plugins: [i18n, router, [VueQueryPlugin, { queryClient: qc }]],
      provide: {
        ...(device ? { [DEVICE_SAVE_KEY as symbol]: device } : {}),
        ...(reset ? { [PIN_RESET_KEY as symbol]: reset } : {}),
      },
    },
  });
  mounted.push({ unmount: () => (wrapper.unmount(), host?.remove()) });
  return wrapper;
}

const note = (w: Awaited<ReturnType<typeof mountSignInPage>>) => w.find('[data-testid="parked"]');

describe('SignInPage', () => {
  it.each([
    ['ru', 'Не удалось войти через Google', 'Не удалось отправить ссылку'],
    ['en', 'Couldn’t sign in with Google', 'Couldn’t send the link'],
  ] as const)(
    'keeps provider diagnostics out of both sign-in paths in %s',
    async (locale, google, email) => {
      const w = await mountSignInPage(locale);
      const diagnostic = new Error('Provider diagnostic');
      signInWithGoogle.mockRejectedValueOnce(diagnostic);
      await w.get('button').trigger('click');
      await flushPromises();
      expect.soft(w.get('[role=alert]').text()).toContain(google);
      expect.soft(w.get('#email').attributes('aria-invalid')).toBeUndefined();
      expect.soft(w.text()).not.toContain(diagnostic.message);
      signInWithMagicLink.mockResolvedValueOnce(err(diagnostic));
      await w.get('#email').setValue('test@example.org');
      await w.get('form').trigger('submit');
      await flushPromises();
      expect(w.get('[role=alert]').text()).toContain(email);
      expect(w.text()).not.toContain(diagnostic.message);
    },
  );

  describe.each(['ru', 'en'] as const)('email link errors in %s', (locale) => {
    it.each([
      ['over_email_send_rate_limit', 429, 'слишком часто', 'Too many requests'],
      ['over_request_rate_limit', 429, 'слишком часто', 'Too many requests'],
      [undefined, 429, 'слишком часто', 'Too many requests'],
      [undefined, 0, 'Нет связи', 'No connection'],
      ['unexpected_failure', 500, 'Попробуйте позже', 'Try again later'],
      ['signup_disabled', 422, 'Попробуйте позже', 'Try again later'],
      ['email_address_invalid', 400, 'Проверьте адрес', 'Check your email address'],
    ] as const)(
      'maps %s (%i) without leaking provider details',
      async (code, status, russian, english) => {
        const w = await mountSignInPage(locale);
        const diagnostic = Object.assign(new Error('Provider diagnostic'), { code, status });
        signInWithMagicLink.mockResolvedValueOnce(err(diagnostic));
        const field = w.get('#email');
        await field.setValue('test@example.org');
        await w.get('form').trigger('submit');
        await flushPromises();
        const alert = w.get('[role=alert]');
        expect(alert.text()).toContain(locale === 'ru' ? russian : english);
        expect(w.text()).not.toContain(diagnostic.message);
        const invalid = code === 'email_address_invalid';
        expect(field.attributes('aria-invalid')).toBe(invalid ? 'true' : undefined);
        expect(field.attributes('aria-describedby')).toBe(invalid ? 'email-error' : undefined);
        if (invalid) {
          expect(alert.attributes('id')).toBe('email-error');
          await field.setValue('another@example.org');
          expect(field.attributes('aria-invalid')).toBeUndefined();
        }
      },
    );
  });

  it('renders the escaped email placeholder as a plain, unbroken address', async () => {
    const wrapper = await mountSignInPage();

    expect(wrapper.get('#email').attributes('placeholder')).toBe('you@example.com');
  });
});

describe('sign-in after the session lapsed', () => {
  it('says the session ended and that the person goes back where they were', async () => {
    lapsed.value = true;
    const wrapper = await mountSignInPage('ru');

    expect(wrapper.get('h1').text()).toBe('Войдите снова');
    expect(wrapper.text()).toContain(
      'Сессия закончилась. После входа вернём вас туда, где вы были.',
    );
  });

  it('takes focus to the heading after a lapse, so the change of screen is heard', async () => {
    // The control that had focus went with the screen the lapse replaced.
    lapsed.value = true;
    const wrapper = await mountSignInPage('ru', undefined, { attached: true });

    expect(document.activeElement).toBe(wrapper.get('h1').element);
  });

  it('leaves focus where it is on the ordinary sign-in', async () => {
    const wrapper = await mountSignInPage('ru', undefined, { attached: true });

    expect(wrapper.get('h1').text()).toBe('Вход');
    expect(document.activeElement).toBe(document.body);
  });

  it('is the ordinary sign-in when nothing lapsed', async () => {
    const wrapper = await mountSignInPage('ru');

    expect(wrapper.get('h1').text()).toBe('Вход');
    expect(wrapper.text()).not.toContain('Сессия закончилась');
  });

  it('counts the writes waiting on the device for the person to sign in', async () => {
    const qc = signedOutClient();
    hold(qc);
    hold(qc);
    const wrapper = await mountSignInPage('ru', qc);

    expect(note(wrapper).text()).toBe(
      '2 записи ждут на этом устройстве. Войдите в тот же аккаунт, и мы их отправим.',
    );
  });

  it('words a single write as one', async () => {
    const qc = signedOutClient();
    hold(qc);
    const wrapper = await mountSignInPage('ru', qc);

    expect(note(wrapper).text()).toBe(
      '1 запись ждёт на этом устройстве. Войдите в тот же аккаунт, и мы её отправим.',
    );
  });

  it('says nothing about writes while none wait, and follows the device as they come and go', async () => {
    const qc = signedOutClient();
    const wrapper = await mountSignInPage('en', qc);
    expect(note(wrapper).exists()).toBe(false);

    hold(qc);
    await vi.waitFor(() =>
      expect(note(wrapper).text()).toBe(
        '1 entry is waiting on this device. Sign in to the same account and we’ll send it.',
      ),
    );

    // Signed out in another tab: the device was cleared, and nothing waits any more.
    qc.clear();
    await vi.waitFor(() => expect(note(wrapper).exists()).toBe(false));
  });
});

describe('sign-in while the device refuses what the tab holds', () => {
  /** A device that turns out to be someone else's once the tab tries to save. */
  function refusing() {
    const taken = ref(true);
    const save = vi.fn(async () => void (taken.value = false));
    return { succeeded: () => taken.value, save, taken };
  }
  const closing = () => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const holding = (n: number) => {
    const qc = signedOutClient();
    for (let i = 0; i < n; i++) hold(qc);
    return qc;
  };

  it.each([
    ['ru', 1, '1 запись только в этой вкладке. Не закрывайте её и войдите в тот же аккаунт.'],
    ['ru', 3, '3 записи только в этой вкладке. Не закрывайте её и войдите в тот же аккаунт.'],
    ['ru', 5, '5 записей только в этой вкладке. Не закрывайте её и войдите в тот же аккаунт.'],
    ['en', 1, '1 entry is only in this tab. Keep the tab open and sign in to the same account.'],
    ['en', 2, '2 entries are only in this tab. Keep the tab open and sign in to the same account.'],
  ] as const)('says in %s that %i would go with the tab', async (locale, n, said) => {
    const wrapper = await mountSignInPage(locale, holding(n), { device: refusing() });
    await flushPromises();

    expect(note(wrapper).text()).toBe(said);
  });

  it('has the browser ask before the tab closes, until the writes are safe or the page is left', async () => {
    const device = refusing();
    const wrapper = await mountSignInPage('ru', holding(1), { device });
    await flushPromises();
    expect(closing()).toBe(true);

    device.taken.value = true;
    await flushPromises();
    expect(closing()).toBe(false);
    expect(note(wrapper).text()).toContain('ждёт на этом устройстве');

    device.taken.value = false;
    await flushPromises();
    expect(closing()).toBe(true);
    wrapper.unmount();
    expect(closing()).toBe(false);
  });

  it('asks the device again when the person comes back to the tab', async () => {
    const device = refusing();
    device.save.mockImplementationOnce(async () => undefined);
    const wrapper = await mountSignInPage('ru', holding(1), { device });
    await flushPromises();
    expect(note(wrapper).text()).toContain('ждёт на этом устройстве');

    document.dispatchEvent(new Event('visibilitychange'));
    await flushPromises();

    expect(note(wrapper).text()).toContain('только в этой вкладке');
  });

  it('neither saves nor asks when nothing waits', async () => {
    const device = refusing();
    device.taken.value = false;
    const wrapper = await mountSignInPage('ru', signedOutClient(), { device });
    await flushPromises();

    expect(note(wrapper).exists()).toBe(false);
    expect(device.save).not.toHaveBeenCalled();
    expect(closing()).toBe(false);
  });

  it.each([true, false])(
    'keeps the tab for a sign-in with Google when only it has them: %s',
    async (only) => {
      const device = only ? refusing() : { succeeded: () => true, save: async () => undefined };
      const wrapper = await mountSignInPage('en', holding(1), { device });
      await flushPromises();

      await wrapper
        .findAll('button')
        .find((b) => b.text().includes('Google'))!
        .trigger('click');

      expect(signInWithGoogle).toHaveBeenLastCalledWith(undefined, only, undefined);
    },
  );
});

describe('one way in at a time', () => {
  const google = (w: Awaited<ReturnType<typeof mountSignInPage>>) =>
    w.get('[data-testid="sign-in-google"]');
  const send = (w: Awaited<ReturnType<typeof mountSignInPage>>) =>
    w.get('[data-testid="sign-in-send"]');
  afterEach(() => {
    vi.useRealTimers();
    signInWithGoogle.mockReset();
    signInWithMagicLink.mockReset();
  });

  it('is free again once Google has a window of its own, and can be tried once more', async () => {
    const only = ref(true);
    const refused = { succeeded: () => only.value, save: async () => void (only.value = false) };
    const qc = signedOutClient();
    hold(qc);
    const w = await mountSignInPage('ru', qc, { device: refused });
    await flushPromises();
    let opened!: () => void;
    signInWithGoogle.mockReturnValueOnce(new Promise<void>((done) => (opened = done)));
    signInWithGoogle.mockResolvedValue(undefined);
    await google(w).trigger('click');
    expect(signInWithGoogle).toHaveBeenLastCalledWith(undefined, true, undefined);
    expect(google(w).attributes('aria-busy')).toBe('true');
    opened();
    await flushPromises();
    window.dispatchEvent(new Event('focus'));
    await flushPromises();
    expect(google(w).attributes('aria-busy')).toBeUndefined();
    await google(w).trigger('click');
    expect(signInWithGoogle).toHaveBeenCalledTimes(2);
  });

  it('waits on in the tab that is itself on the way to Google', async () => {
    const w = await mountSignInPage('ru');
    signInWithGoogle.mockResolvedValue(undefined);
    await google(w).trigger('click');
    await flushPromises();
    window.dispatchEvent(new Event('focus'));
    await flushPromises();
    expect(google(w).attributes('aria-busy')).toBe('true');
  });

  it('sends no link while Google opens, and does not open Google while the link goes out', async () => {
    const w = await mountSignInPage('ru');
    await w.get('#email').setValue('test@example.org');
    let sent!: (outcome: unknown) => void;
    signInWithMagicLink.mockReturnValueOnce(new Promise((done) => (sent = done)));
    await w.get('form').trigger('submit');
    expect(send(w).attributes('aria-busy')).toBe('true');
    expect(google(w).attributes('disabled')).toBeDefined();
    await google(w).trigger('click');
    expect(signInWithGoogle).not.toHaveBeenCalled();
    sent(err(new Error('refused')));
    await flushPromises();
    expect(google(w).attributes('disabled')).toBeUndefined();

    signInWithGoogle.mockReturnValue(new Promise(() => undefined));
    await google(w).trigger('click');
    expect(send(w).attributes('disabled')).toBeDefined();
    expect(send(w).attributes('aria-busy')).toBeUndefined();
    await w.get('form').trigger('submit');
    expect(signInWithMagicLink).toHaveBeenCalledTimes(1);
  });

  it('leaves the other way open when the first one never answers', async () => {
    vi.useFakeTimers();
    const w = await mountSignInPage('ru');
    await w.get('#email').setValue('test@example.org');
    signInWithMagicLink.mockReturnValue(new Promise(() => undefined));
    signInWithGoogle.mockReturnValue(new Promise(() => undefined));
    await google(w).trigger('click');
    await vi.advanceTimersByTimeAsync(TELL_AFTER + 1_000);
    expect(google(w).attributes('aria-busy')).toBeUndefined();
    await w.get('form').trigger('submit');
    expect(signInWithMagicLink).toHaveBeenCalledTimes(1);
    expect(google(w).attributes('disabled')).toBeDefined();
    await vi.advanceTimersByTimeAsync(TELL_AFTER + 1_000);
    expect(google(w).attributes('disabled')).toBeUndefined();
    await google(w).trigger('click');
    expect(signInWithGoogle).toHaveBeenCalledTimes(2);
  });

  /* One after the other they are never both at rest, and each has its own time all the same. */
  it('frees both when the link was silent, Google went nowhere and the link is refused', async () => {
    vi.useFakeTimers();
    const w = await mountSignInPage('ru');
    await w.get('#email').setValue('test@example.org');
    let sent!: (outcome: unknown) => void;
    signInWithMagicLink.mockReturnValueOnce(new Promise((done) => (sent = done)));
    signInWithMagicLink.mockReturnValue(new Promise(() => undefined));
    signInWithGoogle.mockResolvedValue(undefined);
    await w.get('form').trigger('submit');
    await vi.advanceTimersByTimeAsync(13_500);
    await google(w).trigger('click');
    expect(signInWithGoogle).toHaveBeenCalledTimes(1);
    expect(w.get('[data-testid="sign-in-slow"]').text()).toBe(ru.pending.slow);
    sent(err(new Error('refused')));
    await flushPromises();
    expect(w.find('[role="alert"]').exists()).toBe(true);
    /* Google is a moment old: the long wait was the other one's. */
    expect(w.get('[data-testid="sign-in-slow"]').text()).toBe('');
    await vi.advanceTimersByTimeAsync(TELL_AFTER - 1_000);
    expect(google(w).attributes('aria-busy')).toBe('true');
    expect(send(w).attributes('disabled')).toBeDefined();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(google(w).attributes('aria-busy')).toBeUndefined();
    expect(google(w).attributes('disabled')).toBeUndefined();
    expect(send(w).attributes('disabled')).toBeUndefined();
    await w.get('form').trigger('submit');
    expect(signInWithMagicLink).toHaveBeenCalledTimes(2);
  });
});

describe('signing in for a forgotten PIN', () => {
  const at = '/sign-in?redirect=/plan&reset=number';

  it('says what this sign-in does, over the lapse', async () => {
    lapsed.value = true;
    const w = await mountSignInPage('ru', undefined, { at });
    expect(w.get('h1').text()).toBe(ru.auth.signIn.resetTitle);
    expect(w.text()).toContain(ru.auth.signIn.reset);
  });

  it('can be given up: the request ends, the number leaves the address, the way back stays', async () => {
    const cancel = vi.fn(async () => ok(undefined));
    const w = await mountSignInPage('ru', undefined, { at, attached: true, reset: { cancel } });
    await w.get('[data-testid="keep-pin"]').trigger('click');
    await flushPromises();
    expect(cancel).toHaveBeenCalledExactlyOnceWith('number');
    expect(w.vm.$route.query).toEqual({ redirect: '/plan' });
    expect(w.get('[data-testid="pin-kept"]').text()).toBe(ru.auth.signIn.pinKept);
    expect(document.activeElement).toBe(w.get('h1').element);
    expect(w.find('[data-testid="keep-pin"]').exists()).toBe(false);
    await w
      .findAll('button')
      .find((b) => b.text() === ru.auth.signIn.google)!
      .trigger('click');
    expect(signInWithGoogle).toHaveBeenLastCalledWith('/plan', false, undefined);
  });

  it.each([
    ['refuses', async () => err('unavailable')],
    ['is silent', () => new Promise(() => undefined)],
  ])('drops the number and promises nothing when the device %s', async (_, cancel) => {
    const w = await mountSignInPage('ru', undefined, { at, reset: { cancel } });
    await w.get('[data-testid="keep-pin"]').trigger('click');
    await flushPromises();
    expect(w.vm.$route.query).toEqual({ redirect: '/plan' });
    expect(w.find('[data-testid="pin-kept"]').exists()).toBe(false);
  });
});

describe('a sign-in that takes long', () => {
  afterEach(() => void vi.useRealTimers());

  it.each([
    ['the link', 'sign-in-send', signInWithMagicLink],
    ['Google', 'sign-in-google', signInWithGoogle],
  ])('says so in the page, where no notice can: %s', async (_way, button, send) => {
    vi.useFakeTimers();
    send.mockReset();
    send.mockReturnValue(new Promise(() => undefined));
    const wrapper = await mountSignInPage('ru');
    await wrapper.get('input[type=email]').setValue('a@example.test');
    const line = () => wrapper.get('[data-testid="sign-in-slow"]').text();
    if (button === 'sign-in-send') await wrapper.get('form').trigger('submit');
    else await wrapper.get(`[data-testid="${button}"]`).trigger('click');
    await vi.advanceTimersByTimeAsync(4000);
    expect(line()).toBe('');
    await vi.advanceTimersByTimeAsync(2000);
    expect(line()).toBe(ru.pending.slow);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
