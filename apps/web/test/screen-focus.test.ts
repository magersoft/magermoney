/* eslint-disable vue/one-component-per-file -- each screen here is a few lines of render
   function standing in for a routed page; files of their own would scatter one fixture. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, onMounted, ref, useTemplateRef } from 'vue';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter, RouterLink, RouterView, useRoute } from 'vue-router';
import AppShell from '../src/shared/layout/AppShell.vue';
import { HEADING_WAIT_MS, useScreenFocus } from '../src/shared/layout/screen-focus';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';

/*
 * Focus only lands on an element that is in the document, so every mount is
 * attached to the body — and torn down after each test whatever its outcome,
 * or a failed test's screen becomes the next test's heading.
 */
enableAutoUnmount(afterEach);

/** How long the screen gets to show its heading. Short, so the fallback test does not wait. */
const WAIT = 40;

const page = (text: string) => ({ template: `<p>${text}</p>` });

const Accounts = defineComponent({
  setup() {
    return () =>
      h('section', [
        h('h1', 'Accounts'),
        h(RouterLink, { to: '/accounts/1', 'data-testid': 'row-1' }, () => 'One'),
        h(RouterLink, { to: '/accounts/2', 'data-testid': 'row-2' }, () => 'Two'),
        h(
          RouterLink,
          { to: { path: '/accounts', query: { filter: 'cash' } }, 'data-testid': 'filter' },
          () => 'Cash',
        ),
        // The same address as a tab: the screen's own way there, which the tab bar is not.
        h(RouterLink, { to: '/plan', 'data-testid': 'to-plan' }, () => 'Plan'),
      ]);
  },
});

/** One component for every account: the router reuses it when only the id changes. */
const Account = defineComponent({
  setup() {
    const route = useRoute();
    return () =>
      h('section', [
        h('h1', `Account ${String(route.params.id)}`),
        h(RouterLink, { to: '/accounts/2', 'data-testid': 'next' }, () => 'Next'),
      ]);
  },
});

/** A screen whose heading waits for its data, the way an account's detail does. */
const planReady = ref(false);
const Plan = defineComponent({
  setup() {
    return () => (planReady.value ? h('h1', 'Plan') : h('p', 'Loading'));
  },
});

/** A screen that decides where focus goes itself, the way a sheet opened by a route does. */
const OwnFocus = defineComponent({
  setup() {
    const field = useTemplateRef<HTMLInputElement>('field');
    onMounted(() => field.value?.focus());
    return () =>
      h('section', [h('h1', 'New expense'), h('input', { ref: 'field', 'data-testid': 'own' })]);
  },
});

/** A screen that never shows a heading: a load that failed, an id that is gone. */
const Headless = page('Not found');

function makeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: page('home') },
      { path: '/accounts', component: Accounts },
      { path: '/accounts/:id', component: Account },
      { path: '/plan', component: Plan },
      { path: '/goals', component: page('goals') },
      { path: '/settings', component: page('settings') },
      { path: '/expense', component: OwnFocus },
      { path: '/gone', component: Headless },
    ],
  });
}

/** The composition root, cut down to what focus depends on: the shell, the routed screen and the hook. */
const Root = defineComponent({
  props: { wait: { type: Number, default: WAIT } },
  setup({ wait }) {
    useScreenFocus({ wait });
    return () => h(AppShell, null, { default: () => h(RouterView) });
  },
});

/** Mounted after the first navigation has settled, as `main.ts` does. */
async function open(at: string, wait = WAIT) {
  planReady.value = false;
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    fallbackLocale: 'en',
    messages: { ru, en },
  });
  const router = makeRouter();
  await router.push(at);
  await router.isReady();
  const wrapper = mount(Root, {
    props: { wait },
    global: { plugins: [i18n, router] },
    attachTo: document.body,
  });
  await flushPromises();
  return { wrapper, router };
}

const focused = () => document.activeElement;
const heading = () => document.querySelector('main h1');
const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const elapse = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('focus on a screen change', () => {
  it('moves to the heading of the screen the person went to', async () => {
    const { router } = await open('/accounts');
    byTestId('row-1')?.focus();

    await router.push('/accounts/1');
    await flushPromises();

    expect(heading()?.textContent).toBe('Account 1');
    expect(focused()).toBe(heading());
    // A heading is not a control: it takes focus from code, and Tab never stops on it.
    expect(heading()?.getAttribute('tabindex')).toBe('-1');
  });

  it('waits for a heading that arrives after the screen does', async () => {
    // As long as in the app: with the short wait a slow machine gives up before the heading is there.
    const { router } = await open('/accounts', HEADING_WAIT_MS);

    await router.push('/plan');
    await flushPromises();
    expect(heading()).toBeNull();

    planReady.value = true;
    await flushPromises();
    expect(heading()?.textContent).toBe('Plan');
    // happy-dom reports DOM mutations on a timer, where a browser uses a microtask.
    await vi.waitFor(() => expect(focused()).toBe(heading()));
  });

  it('treats another account on the same screen as a new screen', async () => {
    const { router } = await open('/accounts/1');
    byTestId('next')?.focus();

    await router.push('/accounts/2');
    await flushPromises();

    expect(heading()?.textContent).toBe('Account 2');
    expect(focused()).toBe(heading());
  });

  it('leaves focus where it is when only the filter in the address changes', async () => {
    const { router } = await open('/accounts/1');
    await router.push('/accounts');
    await flushPromises();
    expect(focused()).toBe(heading());

    byTestId('filter')?.focus();
    await router.push('/accounts?filter=cash');
    await flushPromises();
    await elapse(WAIT * 2);

    expect(focused()).toBe(byTestId('filter'));
  });

  it('takes the person back to the link they left the screen by', async () => {
    const { router } = await open('/accounts');
    byTestId('row-2')?.focus();
    await router.push('/accounts/2');
    await flushPromises();
    expect(focused()).toBe(heading());

    router.back();
    await flushPromises();

    expect(heading()?.textContent).toBe('Accounts');
    expect(focused()).toBe(byTestId('row-2'));
  });

  it('goes back to the heading when the person left by the tab bar', async () => {
    const { router } = await open('/accounts');
    planReady.value = true;
    // The tab bar is the same on every screen, so focus there says nothing about where the person was.
    document.querySelector<HTMLElement>('nav a[href="/plan"]')?.focus();
    await router.push('/plan');
    await flushPromises();
    expect(heading()?.textContent).toBe('Plan');
    expect(focused()).toBe(heading());

    router.back();
    await flushPromises();

    expect(heading()?.textContent).toBe('Accounts');
    expect(focused()).toBe(heading());
  });

  it('lets a screen that puts focus somewhere itself keep it', async () => {
    const { router } = await open('/accounts/1');
    await router.push('/accounts');
    await flushPromises();
    expect(focused()).toBe(heading());

    await router.push('/expense');
    await flushPromises();
    await elapse(WAIT * 2);

    expect(focused()).toBe(byTestId('own'));
  });

  it('settles on the main area when no heading arrives in time', async () => {
    const { router } = await open('/accounts');
    byTestId('row-1')?.focus();

    await router.push('/gone');
    await flushPromises();
    await elapse(WAIT * 2);

    expect(focused()).toBe(document.querySelector('main'));
  });

  it('does not move focus on the first screen the app opens with', async () => {
    const { router } = await open('/accounts');
    await elapse(WAIT * 2);
    expect(focused()).toBe(document.body);

    await router.push('/accounts/1');
    await flushPromises();
    expect(focused()).toBe(heading());
  });
});
