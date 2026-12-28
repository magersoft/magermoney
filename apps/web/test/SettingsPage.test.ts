import { afterEach, describe, expect, it, vi } from 'vitest';
import { config, flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin, onlineManager } from '@tanstack/vue-query';
import { createPinia, setActivePinia } from 'pinia';
import { routerKey } from 'vue-router';
import { createI18n } from 'vue-i18n';
import { AVATAR_COLORS } from '@magermoney/domain';
import { Select, SelectItem } from '@magermoney/ui';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';
import { defaultQueryOptions } from '../src/app/query.js';
import { API_KEY, OWNER_KEY } from '../src/shared/api/use-api.js';
import { UNSAVED_KEY } from '../src/shared/api/unsaved-writes.js';
import SettingsPage from '../src/modules/profile/ui/SettingsPage.vue';
import { i18n as appI18n } from '../src/app/i18n.js';
import { applyTheme, useTheme } from '../src/shared/theme';
import { useSessionStore } from '../src/modules/auth';
import { PRIVACY_KEY } from '../src/shared/privacy';
import { said as toastText } from './fixtures/toasts';
import { privacyDevice } from './fixtures/privacy-tab';

const auth = vi.hoisted(() => ({ signOut: vi.fn(async () => ({ error: null })) }));
vi.mock('../src/modules/auth/infrastructure/supabase.js', () => ({
  supabase: () => ({ auth: { signOut: auth.signOut } }),
}));

const { toast } = vi.hoisted(() => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast }) };
});

const profile = {
  id: '11111111-1111-4111-8111-111111111111',
  displayName: null,
  locale: 'en',
  defaultCurrency: 'USD',
  reportingCurrencies: ['USD', 'EUR'],
  onboardingCompletedAt: null,
  avatarEmoji: null,
  avatarColor: null,
};
const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

function mountSettings() {
  return mount(SettingsPage, {
    global: {
      plugins: [
        createPinia(),
        [
          VueQueryPlugin,
          { queryClient: new QueryClient({ defaultOptions: { queries: { retry: false } } }) },
        ],
        createI18n({ legacy: false, locale: 'en', fallbackLocale: 'en', messages: { ru, en } }),
      ],
      provide: {
        [API_KEY as unknown as string]: {
          fetch: async (path: string) => json(path === '/me' ? profile : []),
        },
      },
      stubs: { RouterLink: RouterLinkStub },
      mocks: { $router: { push: () => undefined } },
    },
  });
}

describe('SettingsPage', () => {
  /*
   * The top bar used to carry a theme toggle, and it was the only tested way
   * to change the theme. The bar is navigation and one screen action now, so
   * this screen is the whole of it — and the only thing holding the preference
   * to the document.
   */
  it('is the only place the theme is changed, and changing it reaches the document', async () => {
    const { theme, set } = useTheme();
    set('system');
    applyTheme('system');

    const w = mountSettings();
    await flushPromises();

    /* Reka's trigger shows the bound value; the translated item list is portalled. */
    expect(
      w
        .findAll('h2 + [data-slot="row-group"]')
        .map(
          (group) =>
            group.find('input, button, a').attributes('data-testid') ??
            group.find('button').attributes('aria-labelledby'),
        ),
    ).toEqual([
      'settings-avatar',
      'settings-currencies',
      'theme-label',
      'settings-hide-amounts',
      'settings-first-run',
      'settings-sign-out',
    ]);
    expect(w.get('[aria-labelledby="theme-label"]').text()).toBe('system');

    set('dark');
    await flushPromises();
    expect(theme.value).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(w.get('[aria-labelledby="theme-label"]').text()).toBe('dark');

    set('system');
    applyTheme('system');
  });

  it('selects one wide group at a time', async () => {
    const w = mountSettings();
    await flushPromises();
    for (const id of ['money', 'security', 'profile']) {
      const button = w.get('[aria-controls="settings-' + id + '"]');
      await button.trigger('click');
      expect(button.attributes('aria-current')).toBe('true');
      expect(w.get('#settings-' + id).classes()).not.toContain('lg:hidden');
      expect(w.findAll('section.lg\\:hidden')).toHaveLength(5);
    }
    w.unmount();
  });

  it('is where the rates screen and the first steps are reached from', async () => {
    const w = mount(SettingsPage, {
      global: {
        plugins: [
          createPinia(),
          [
            VueQueryPlugin,
            { queryClient: new QueryClient({ defaultOptions: { queries: { retry: false } } }) },
          ],
          createI18n({ legacy: false, locale: 'en', fallbackLocale: 'en', messages: { ru, en } }),
        ],
        provide: {
          [API_KEY as unknown as string]: {
            fetch: async (path: string) => json(path === '/me' ? profile : []),
          },
        },
        stubs: { RouterLink: RouterLinkStub },
        mocks: { $router: { push: () => undefined } },
      },
    });
    await flushPromises();
    const link = w
      .findAllComponents(RouterLinkStub)
      .find((l) => l.props('to') === '/settings/rates');
    expect(link?.text()).toContain('Exchange rates');
    // The address that starts them over, not the one of a step (`provideFirstRun`).
    const again = w.findAllComponents(RouterLinkStub).find((l) => l.props('to') === '/start');
    expect(again?.text()).toContain('First steps');
  });

  describe('the screen lock', () => {
    const row = (w: ReturnType<typeof mountSettings>) => w.get('[data-testid="settings-lock"]');

    it('says how it stands and leads to its settings', async () => {
      const w = mountSettings();
      await flushPromises();
      expect(row(w).text()).toContain(en.lockSettings.status.off);
      expect(
        w.findAllComponents(RouterLinkStub).some((link) => link.props('to') === '/settings/lock'),
      ).toBe(true);
    });

    it('does not call a lock it could not read "off"', async () => {
      const device = privacyDevice();
      const privacy = await device.tab('test');
      config.global.provide = { [PRIVACY_KEY as symbol]: privacy };
      const w = mountSettings();
      device.storage.get = async () => {
        throw new Error('locked');
      };
      await privacy.resume();
      await flushPromises();
      expect(privacy.enabled.value).toBe(false);
      expect(privacy.failed.value).toBe(true);
      expect(row(w).text()).toContain(en.lockSettings.status.unknown);
      expect(row(w).text()).not.toContain(en.lockSettings.status.off);
    });
  });

  /*
   * Signing out clears the device, and with it every write that never reached
   * the server: the ones still waiting for a connection and the ones the server
   * refused. The person is asked first, and only when there are any.
   */
  describe('signing out', () => {
    const OTHER = '22222222-2222-4222-8222-222222222222';

    function mountWith(onDevice: (qc: QueryClient) => void) {
      const pinia = createPinia();
      setActivePinia(pinia);
      useSessionStore().user = { id: profile.id, email: null };
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      onDevice(qc);
      const push = vi.fn(async () => undefined);
      const w = mount(SettingsPage, {
        attachTo: document.body,
        global: {
          plugins: [
            pinia,
            [VueQueryPlugin, { queryClient: qc }],
            createI18n({ legacy: false, locale: 'en', fallbackLocale: 'en', messages: { ru, en } }),
          ],
          provide: {
            [API_KEY as unknown as string]: {
              fetch: async (path: string) => json(path === '/me' ? profile : []),
            },
            [OWNER_KEY as unknown as string]: () => profile.id,
            [routerKey as unknown as string]: { push },
          },
          stubs: { RouterLink: RouterLinkStub },
        },
      });
      return { w, push };
    }

    /** A write waiting for a connection, as the cache holds it. */
    const parked = (qc: QueryClient, ownerId: string) =>
      qc.getMutationCache().build(qc, { mutationKey: ['accounts', 'record-balance'] }, {
        status: 'pending',
        isPaused: true,
        variables: { ownerId },
      } as never);
    const unsaved = (...owners: string[]) =>
      owners.map((ownerId, i) => ({ id: `w${i}`, variables: { ownerId } }));

    const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
    const button = (root: ParentNode, name: string) =>
      [...root.querySelectorAll<HTMLButtonElement>('button')].find(
        (b) => b.textContent?.trim() === name,
      );

    afterEach(() => {
      document.body.innerHTML = '';
      auth.signOut.mockClear();
    });

    it('asks first, counting the person’s writes that never reached the server', async () => {
      const { w, push } = mountWith((qc) => {
        parked(qc, profile.id);
        parked(qc, OTHER);
        qc.setQueryData(UNSAVED_KEY, unsaved(profile.id, OTHER));
      });
      await flushPromises();

      await w.get('[data-testid="settings-sign-out"]').trigger('click');
      await flushPromises();

      expect(dialog()?.textContent).toContain('Sign out and delete 2 entries?');
      expect(auth.signOut).not.toHaveBeenCalled();
      expect(push).not.toHaveBeenCalled();
      /* The way back is where the focus lands. */
      expect(document.activeElement?.textContent?.trim()).toBe('Stay');
    });

    it('counts the writes that carry no owner: only the person signed in here can have made them', async () => {
      // A new expense, goal or budget made offline names nobody; sign-out deletes it all the same.
      const { w } = mountWith((qc) =>
        qc.getMutationCache().build(qc, { mutationFn: async () => undefined }, {
          status: 'pending',
          isPaused: true,
          variables: { input: { name: 'Rent' } },
        } as never),
      );
      await flushPromises();

      await w.get('[data-testid="settings-sign-out"]').trigger('click');
      await flushPromises();

      expect(dialog()?.textContent).toContain('Sign out and delete 1 entry?');
      expect(auth.signOut).not.toHaveBeenCalled();
    });

    it('stays signed in when the person changes their mind', async () => {
      const { w } = mountWith((qc) => parked(qc, profile.id));
      await flushPromises();
      await w.get('[data-testid="settings-sign-out"]').trigger('click');
      await flushPromises();

      button(dialog()!, 'Stay')!.click();
      await flushPromises();

      expect(dialog()).toBeNull();
      expect(auth.signOut).not.toHaveBeenCalled();
    });

    it('signs out once the person confirms', async () => {
      const { w, push } = mountWith((qc) => parked(qc, profile.id));
      await flushPromises();
      await w.get('[data-testid="settings-sign-out"]').trigger('click');
      await flushPromises();
      expect(dialog()?.textContent).toContain('Sign out and delete 1 entry?');

      button(dialog()!, 'Sign out and delete')!.click();
      await flushPromises();

      expect(auth.signOut).toHaveBeenCalledOnce();
      expect(push).toHaveBeenCalledWith({ name: 'sign-in' });
    });

    it('leaves the way on to the switch when the device is someone else’s by now', async () => {
      const { w, push } = mountWith(() => undefined);
      await flushPromises();
      const store = useSessionStore();
      store.follow({ id: profile.id }, 'mine');
      const claims = { sub: OTHER, session_id: crypto.randomUUID(), exp: 4102444800 };
      localStorage.setItem(
        'sb-127-auth-token',
        JSON.stringify({
          user: { id: OTHER },
          access_token: ['x', btoa(JSON.stringify(claims)), 'x'].join('.'),
          refresh_token: 'fixture',
          expires_at: claims.exp,
        }),
      );
      try {
        await w.get('[data-testid="settings-sign-out"]').trigger('click');
        await flushPromises();
      } finally {
        localStorage.removeItem('sb-127-auth-token');
      }

      expect(auth.signOut).not.toHaveBeenCalled();
      expect(push).not.toHaveBeenCalled();
      expect(store.user?.id).toBe(OTHER);
    });

    it('signs out straight away when everything has reached the server', async () => {
      const { w, push } = mountWith((qc) => {
        parked(qc, OTHER);
        qc.setQueryData(UNSAVED_KEY, unsaved(OTHER));
      });
      await flushPromises();

      await w.get('[data-testid="settings-sign-out"]').trigger('click');
      await flushPromises();

      expect(dialog()).toBeNull();
      expect(auth.signOut).toHaveBeenCalledOnce();
      expect(push).toHaveBeenCalledWith({ name: 'sign-in' });
    });
  });

  describe('the profile', () => {
    /*
     * A server that remembers: a PATCH changes what the next GET returns, so a
     * refetch after the write does not paint the old disc back.
     */
    function server() {
      let stored = { ...profile, displayName: 'Vlad' as string | null };
      const patches: unknown[] = [];
      const fetch = vi.fn(async (path: string, init?: RequestInit) => {
        if (path !== '/me') return json([]);
        if (init?.method === 'PATCH') {
          const body = JSON.parse(String(init.body));
          patches.push(body);
          stored = { ...stored, ...body };
        }
        return json(stored);
      });
      return { fetch, patches };
    }

    function mountProfile(
      fetch: (path: string, init?: RequestInit) => Promise<Response>,
      i18n = createI18n({
        legacy: false,
        locale: 'en',
        fallbackLocale: 'en',
        messages: { ru, en },
      }),
    ) {
      const pinia = createPinia();
      setActivePinia(pinia);
      useSessionStore().user = { id: profile.id, email: 'vlad@example.com' };
      return mount(SettingsPage, {
        attachTo: document.body,
        global: {
          plugins: [
            pinia,
            [
              VueQueryPlugin,
              {
                queryClient: new QueryClient({
                  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
                }),
              },
            ],
            i18n,
          ],
          provide: { [API_KEY as unknown as string]: { fetch } },
          stubs: { RouterLink: RouterLinkStub },
          mocks: { $router: { push: () => undefined } },
        },
      });
    }

    const disc = (root: ParentNode) =>
      root.querySelector<HTMLElement>(
        '[data-testid="settings-avatar"] [data-slot="profile-avatar"]',
      );
    const inSheet = (id: string) =>
      document.querySelector<HTMLElement>(`[data-testid="avatar-sheet"] [data-testid="${id}"]`);

    afterEach(() => {
      document.body.innerHTML = '';
      // The app's own instance outlives the test; it starts where the app does.
      appI18n.global.locale.value = 'ru';
    });

    /*
     * A screen reader picks its voice by the page's `lang`, so the language the
     * person reads has to reach it. Mounted with the app's own i18n, because the
     * page's `lang` follows that instance and no other. The profile's language
     * is already applied when the screen opens — by the account's root, on every
     * screen (`interface-language.test.ts`) — so the screen starts in English.
     */
    it('puts the language the switch picks into the page’s lang and the profile', async () => {
      const { fetch, patches } = server();
      appI18n.global.locale.value = 'en';
      const w = mountProfile(fetch, appI18n);
      await flushPromises();
      expect(document.documentElement.lang).toBe('en');

      const language = w
        .findAllComponents(Select)
        .find((s) => s.find('[aria-labelledby="language-label"]').exists());
      if (!language) throw new Error('no language switch on the screen');
      for (const locale of ['ru', 'en']) {
        const option = language
          .findAllComponents(SelectItem)
          .find((item) => item.props('value') === locale);
        expect(option?.vm.$attrs.lang).toBe(locale);
      }
      language.vm.$emit('update:modelValue', 'ru');
      await flushPromises();

      expect(appI18n.global.locale.value).toBe('ru');
      expect(document.documentElement.lang).toBe('ru');
      expect(patches).toContainEqual({ locale: 'ru' });
    });

    it('translates a profile refusal even if the language changes while the toast is up', async () => {
      toast.error.mockClear();
      const w = mountProfile(
        async (path, init) =>
          init?.method === 'PATCH'
            ? new Response(JSON.stringify({ code: 'FORBIDDEN', message: 'Provider diagnostic' }), {
                status: 403,
              })
            : json(path === '/me' ? profile : []),
        appI18n,
      );
      await flushPromises();
      await w.get('#display-name').setValue('Alpha');
      await w.get('#display-name').trigger('change');
      await flushPromises();
      expect(toastText(toast.error)).toEqual([ru.settings.saveFailed]);
      appI18n.global.locale.value = 'en';
      expect(toastText(toast.error)).toEqual([en.settings.saveFailed]);
    });

    it('comes first, with the disc, the name and the e-mail of the session', async () => {
      const w = mountProfile(server().fetch);
      await flushPromises();

      const section = w.get('[data-testid="settings-profile"]');
      /* Ahead of every parameter row, the first of which is the language. */
      const language = w.get('#language-label').element;
      expect(
        section.element.compareDocumentPosition(language) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(section.get('h2').text()).toBe('Profile');
      expect(section.get('[data-testid="settings-avatar"]').attributes('aria-label')).toBe(
        'Change avatar',
      );
      expect(disc(section.element)?.textContent?.trim()).toBe('V');
      expect((section.get('#display-name').element as HTMLInputElement).value).toBe('Vlad');
      expect(section.get('[data-testid="settings-email"]').text()).toBe('vlad@example.com');
    });

    it('keeps the name in the profile only, not again among the parameters', async () => {
      const w = mountProfile(server().fetch);
      await flushPromises();
      expect(w.findAll('#display-name')).toHaveLength(1);
      expect(w.findAll('input[autocomplete="name"]')).toHaveLength(1);
    });

    it('still saves the name on change, without a Save button', async () => {
      const { fetch, patches } = server();
      const w = mountProfile(fetch);
      await flushPromises();
      await w.get('#display-name').setValue('Vladislav');
      await w.get('#display-name').trigger('change');
      await flushPromises();
      expect(patches).toEqual([{ displayName: 'Vladislav' }]);
    });

    it('saves an emoji the moment it is picked, and the disc shows it', async () => {
      const { fetch, patches } = server();
      const w = mountProfile(fetch);
      await flushPromises();

      await w.get('[data-testid="settings-avatar"]').trigger('click');
      await flushPromises();
      inSheet('avatar-emoji-🦊')!.click();
      await flushPromises();

      expect(patches).toEqual([{ avatarEmoji: '🦊' }]);
      expect(disc(w.element)?.textContent?.trim()).toBe('🦊');
      expect(inSheet('avatar-emoji-🦊')!.getAttribute('aria-checked')).toBe('true');
      expect(inSheet('avatar-emoji-initial')!.getAttribute('aria-checked')).toBe('false');

      /* Going back to the letter is a choice in the same row. */
      inSheet('avatar-emoji-initial')!.click();
      await flushPromises();
      expect(patches.at(-1)).toEqual({ avatarEmoji: null });
      expect(disc(w.element)?.textContent?.trim()).toBe('V');
    });

    it('walks the colours with the arrow keys, saving and moving focus as it goes', async () => {
      const { fetch, patches } = server();
      const w = mountProfile(fetch);
      await flushPromises();
      await w.get('[data-testid="settings-avatar"]').trigger('click');
      await flushPromises();

      const none = inSheet('avatar-color-none')!;
      expect(none.getAttribute('aria-checked')).toBe('true');
      expect(none.tabIndex).toBe(0);
      expect(inSheet('avatar-color-red')!.tabIndex).toBe(-1);
      expect(inSheet('avatar-color-red')!.getAttribute('aria-label')).toBe('Red');

      none.focus();
      none.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      await flushPromises();

      expect(patches).toEqual([{ avatarColor: 'red' }]);
      expect(inSheet('avatar-color-red')!.getAttribute('aria-checked')).toBe('true');
      expect(document.activeElement).toBe(inSheet('avatar-color-red'));
      expect(disc(w.element)?.dataset.color).toBe('red');

      /* Wraps backwards from the first choice to the last. */
      inSheet('avatar-color-red')!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }),
      );
      await flushPromises();
      inSheet('avatar-color-none')!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }),
      );
      await flushPromises();
      expect(patches.at(-1)).toEqual({ avatarColor: 'pink' });
    });
  });
});

/*
 * A profile change made with no connection is kept on the device and sent when
 * the network is back (ADR 0012 registers it for the offline queue). The screen
 * says so at once instead of waiting on a write that cannot answer for hours.
 */
describe('SettingsPage with no connection', () => {
  afterEach(() => {
    onlineManager.setOnline(true);
    document.body.innerHTML = '';
    toast.mockClear();
    toast.error.mockClear();
    auth.signOut.mockClear();
  });

  /**
   * The screen on the app's own client, over a server that remembers and a
   * network that can be cut: while it is down, every write finds nothing.
   */
  function mountOffline() {
    const net = { down: false };
    const i18n = createI18n({
      legacy: false,
      locale: 'en',
      fallbackLocale: 'en',
      messages: { ru, en },
    });
    let stored = { ...profile, displayName: 'Vlad' as string | null };
    const patches: unknown[] = [];
    const fetch = vi.fn(async (path: string, init?: RequestInit) => {
      if (path !== '/me') return json([]);
      if (init?.method === 'PATCH') {
        if (net.down) throw new TypeError('Failed to fetch');
        const body = JSON.parse(String(init.body));
        patches.push(body);
        stored = { ...stored, ...body };
      }
      return json(stored);
    });
    const pinia = createPinia();
    setActivePinia(pinia);
    useSessionStore().user = { id: profile.id, email: null };
    const queryClient = new QueryClient({
      defaultOptions: { ...defaultQueryOptions, queries: { retry: false } },
    });
    const w = mount(SettingsPage, {
      attachTo: document.body,
      global: {
        plugins: [pinia, [VueQueryPlugin, { queryClient }], i18n],
        provide: {
          [API_KEY as unknown as string]: { fetch },
          [OWNER_KEY as unknown as string]: () => profile.id,
          [routerKey as unknown as string]: { push: vi.fn(async () => undefined) },
        },
        stubs: { RouterLink: RouterLinkStub },
      },
    });
    return {
      w,
      i18n,
      queryClient,
      patches,
      goOffline: () => {
        net.down = true;
        onlineManager.setOnline(false);
      },
      goOnline: () => {
        net.down = false;
        onlineManager.setOnline(true);
      },
    };
  }

  /** Every toast raised with this message, with the options it was raised with. */
  const said = (message: string) =>
    toast.mock.calls.filter((_, index) => toastText(toast)[index] === message);

  it('says a new name is kept on the device, and sends it once the connection is back', async () => {
    const { w, i18n, patches, goOffline, goOnline } = mountOffline();
    await flushPromises();
    goOffline();

    await w.get('#display-name').setValue('Vladislav');
    await w.get('#display-name').trigger('change');

    await vi.waitFor(() => expect(said(en.offline.saved)).toHaveLength(1), { timeout: 3000 });
    expect(toast.error).not.toHaveBeenCalled();
    expect(patches).toEqual([]);
    i18n.global.locale.value = 'ru';
    expect.soft(toastText(toast)).toEqual([ru.offline.saved]);

    goOnline();
    await vi.waitFor(() => expect(patches).toEqual([{ displayName: 'Vladislav' }]), {
      timeout: 3000,
    });
    w.unmount();
  }, 10000);

  /*
   * The arrow keys save on every step. Offline, every step is kept on the
   * device, and one toast says so rather than a pile of the same sentence.
   */
  it('says once that a walk through the colours is kept, and sends every step in order', async () => {
    const { w, patches, goOffline, goOnline } = mountOffline();
    await flushPromises();
    await w.get('[data-testid="settings-avatar"]').trigger('click');
    await flushPromises();
    goOffline();

    const [first, second] = AVATAR_COLORS;
    const color = (id: string) =>
      document.querySelector<HTMLElement>(
        `[data-testid="avatar-sheet"] [data-testid="avatar-color-${id}"]`,
      )!;
    color('none').focus();
    color('none').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await flushPromises();
    color(first).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));

    await vi.waitFor(() => expect(said(en.offline.saved)).toHaveLength(2), { timeout: 3000 });
    const [one, two] = said(en.offline.saved).map(([, options]) => options as { id?: unknown });
    expect(one?.id).toBeDefined();
    expect(two?.id).toBe(one?.id);
    expect(toast.error).not.toHaveBeenCalled();

    goOnline();
    await vi.waitFor(
      () => expect(patches).toEqual([{ avatarColor: first }, { avatarColor: second }]),
      { timeout: 5000 },
    );
    w.unmount();
  }, 15000);

  /* Signing out deletes what never reached the server, so the question counts it (ADR 0011). */
  it('counts a change kept on the device before signing out', async () => {
    const { w, queryClient, goOffline } = mountOffline();
    await flushPromises();
    goOffline();

    await w.get('#display-name').setValue('Vladislav');
    await w.get('#display-name').trigger('change');
    await vi.waitFor(
      () => expect(queryClient.getMutationCache().getAll()[0]?.state.isPaused).toBe(true),
      { timeout: 3000 },
    );

    await w.get('[data-testid="settings-sign-out"]').trigger('click');
    await flushPromises();

    expect(auth.signOut).not.toHaveBeenCalled();
    const asked = document.querySelector('[role="alertdialog"]');
    expect(asked).not.toBeNull();
    expect(asked!.textContent).toContain('Sign out and delete 1 entry?');
    w.unmount();
  }, 10000);
});
