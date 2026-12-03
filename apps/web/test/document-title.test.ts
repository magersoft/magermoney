/* eslint-disable vue/one-component-per-file -- each screen here is a few lines of render
   function standing in for a routed page; files of their own would scatter one fixture. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defineComponent, h, ref } from 'vue';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createI18n, useI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter, RouterView, useRoute } from 'vue-router';
import AppShell from '../src/shared/layout/AppShell.vue';
import { useDocumentTitle } from '../src/shared/layout/document-title';
import { providePageBar, usePageTitle } from '../src/shared/layout/page-bar';
import { useScreenFocus } from '../src/shared/layout/screen-focus';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';

/* Focus only lands on an element in the document, and one test's screen must not be the next one's. */
enableAutoUnmount(afterEach);

/** A screen that names itself in the bar, the way most screens do. */
const Accounts = defineComponent({
  setup() {
    const { t } = useI18n();
    usePageTitle(() => t('accounts.title'));
    return () => h('section', [h('h1', t('accounts.title'))]);
  },
});

/** A screen that learns its name with its data, the way an account's screen does. */
const accountName = ref<string | null>(null);
const Account = defineComponent({
  setup() {
    usePageTitle(() => accountName.value);
    return () => h('section', [h('h1', accountName.value ?? '')]);
  },
});

/** A tab's own screen: its large heading names it, and the bar stays empty. */
const Home = defineComponent({
  setup() {
    const { t } = useI18n();
    return () => h('section', [h('h1', t('dashboard.title'))]);
  },
});

/** Sign-in is drawn outside the shell, where there is no bar to name it in. */
const SignIn = defineComponent({
  setup() {
    const { t } = useI18n();
    return () => h('section', [h('h1', t('auth.signIn.title'))]);
  },
});

/** Named by nobody: neither the screen nor its route. */
const Nameless = { template: '<p>nothing here</p>' };

function makeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: Home, meta: { title: 'dashboard.title' } },
      { path: '/accounts', component: Accounts, meta: { title: 'accounts.title' } },
      { path: '/accounts/:id', component: Account, meta: { title: 'accounts.detailTitle' } },
      {
        path: '/sign-in',
        component: SignIn,
        meta: { public: true, title: 'auth.signIn.title' },
      },
      { path: '/nameless', component: Nameless },
      // Where the shell's tab links lead; never visited here.
      { path: '/plan', component: Nameless },
      { path: '/goals', component: Nameless },
      { path: '/settings', component: Nameless },
    ],
  });
}

/**
 * The composition root, cut down to what the tab's title depends on: the bar
 * opened above both layouts, the shell for private screens, the bare page for
 * public ones — and focus, which names the screen to a reader at the same moment.
 */
const Root = defineComponent({
  setup() {
    const route = useRoute();
    const bar = providePageBar();
    useDocumentTitle(() => bar.title.value);
    useScreenFocus({ wait: 40 });
    return () =>
      route.meta.public
        ? h('main', [h(RouterView)])
        : h(AppShell, null, { default: () => h(RouterView) });
  },
});

async function open(at: string) {
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    fallbackLocale: 'en',
    messages: { ru, en },
  });
  const router = makeRouter();
  await router.push(at);
  await router.isReady();
  mount(Root, { global: { plugins: [i18n, router] }, attachTo: document.body });
  await flushPromises();
  return { router, i18n };
}

beforeEach(() => {
  // What index.html would leave behind is exactly what these tests must not pass on.
  document.title = '';
  accountName.value = null;
});

describe('the tab title', () => {
  it('names the screen, then the app', async () => {
    await open('/accounts');

    expect(document.title).toBe('Accounts — Magermoney');
  });

  it('changes with the screen the person moves to', async () => {
    const { router } = await open('/accounts');

    await router.push('/');
    await flushPromises();
    expect(document.title).toBe('Home — Magermoney');

    await router.push('/accounts');
    await flushPromises();
    expect(document.title).toBe('Accounts — Magermoney');
  });

  it('names a screen with nothing in the bar after its route', async () => {
    await open('/');

    expect(document.title).toBe('Home — Magermoney');
  });

  it('names sign-in, which is drawn with no bar at all', async () => {
    const { router } = await open('/accounts');

    await router.push('/sign-in');
    await flushPromises();

    expect(document.title).toBe('Sign in — Magermoney');
  });

  it('puts the name a screen learns from its data in place of its route’s', async () => {
    const { router } = await open('/accounts');

    await router.push('/accounts/1');
    await flushPromises();
    expect(document.title).toBe('Account — Magermoney');

    accountName.value = 'Cash';
    await flushPromises();
    expect(document.title).toBe('Cash — Magermoney');
  });

  it('follows the language', async () => {
    const { router, i18n } = await open('/accounts');

    i18n.global.locale.value = 'ru';
    await flushPromises();
    expect(document.title).toBe('Счета — Magermoney');

    await router.push('/');
    await flushPromises();
    expect(document.title).toBe('Главная — Magermoney');
  });

  it('falls back to the app’s name, never to nothing', async () => {
    await open('/nameless');

    expect(document.title).toBe('Magermoney');
  });

  it('is in place by the time focus reaches the new screen’s heading', async () => {
    const { router } = await open('/accounts');
    const seen: string[] = [];
    const record = () => seen.push(document.title);
    document.addEventListener('focusin', record);

    await router.push('/');
    await flushPromises();
    document.removeEventListener('focusin', record);

    expect(document.activeElement).toBe(document.querySelector('main h1'));
    expect(seen).toEqual(['Home — Magermoney']);
  });

  it('leaves the bar showing the screen’s name when the root opened the bar', async () => {
    await open('/accounts');

    expect(document.querySelector('[data-testid="page-title"]')?.textContent?.trim()).toBe(
      'Accounts',
    );
  });
});
