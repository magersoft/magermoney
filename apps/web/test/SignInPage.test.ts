import { afterEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import { mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { createI18n } from 'vue-i18n';
import { createRouter, createMemoryHistory } from 'vue-router';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';
import { ruPlural } from '../src/app/i18n.js';
import { PARKED_OFFLINE } from '../src/shared/api/offline-write.js';
import { SessionMutationCache } from '../src/shared/api/session-hold.js';

const lapsed = vi.hoisted(() => ({ value: false }));
vi.mock('@/modules/auth/application/use-session', () => ({
  useSession: () => ({
    user: ref(null),
    ready: ref(true),
    lapsed: ref(lapsed.value),
    signInWithGoogle: vi.fn(),
    signInWithMagicLink: vi.fn(),
    signOut: vi.fn(),
    getAccessToken: vi.fn(),
  }),
}));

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
  { attached = false } = {},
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
  router.push('/sign-in');
  await router.isReady();

  // In the document, where focus is real.
  const host = attached ? document.body.appendChild(document.createElement('div')) : undefined;
  const wrapper = mount(SignInPage, {
    attachTo: host,
    global: { plugins: [i18n, router, [VueQueryPlugin, { queryClient: qc }]] },
  });
  mounted.push({ unmount: () => (wrapper.unmount(), host?.remove()) });
  return wrapper;
}

const note = (w: Awaited<ReturnType<typeof mountSignInPage>>) => w.find('[data-testid="parked"]');

describe('SignInPage', () => {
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
        "1 entry is waiting on this device. Sign in to the same account and we'll send it.",
      ),
    );

    // Signed out in another tab: the device was cleared, and nothing waits any more.
    qc.clear();
    await vi.waitFor(() => expect(note(wrapper).exists()).toBe(false));
  });
});
