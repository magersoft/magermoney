/* eslint-disable vue/one-component-per-file -- the stand-in screen and its host are fixtures. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, type Component } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import { createI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';
import { pageReloader } from '../src/shared/layout/reload.js';
import { opens, WAIT_LIMIT_MS } from '../src/shared/layout/start-wait.js';
import {
  isChunkLoadError,
  LOADING_DELAY_MS,
  routeComponent,
  routeForm,
} from '../src/shared/layout/route-fallback.js';

vi.mock('../src/shared/layout/start-wait.js', { spy: true });

const i18n = () =>
  createI18n({ legacy: false, locale: 'en', fallbackLocale: 'en', messages: { ru, en } });

/**
 * A routed screen is rendered by a parent, never mounted as the root: an async
 * component has no instance of its own until its chunk arrives, and test-utils
 * needs one to read the DOM from. The host is the router-view stand-in.
 */
const host = (screen: Component) =>
  mount(defineComponent({ setup: () => () => h(screen) }), {
    global: { plugins: [i18n()] },
  });

afterEach(() => vi.restoreAllMocks());

describe('routeComponent', () => {
  it('renders the screen once its chunk arrives', async () => {
    const Page = defineComponent({ setup: () => () => h('p', 'the page') });
    // `__esModule` is what Vue looks for before it unwraps `default`; a real
    // `import()` carries it, a hand-made object does not.
    const w = host(routeComponent(() => Promise.resolve({ default: Page, __esModule: true })));
    await flushPromises();
    expect(w.text()).toContain('the page');
  });

  it('offers a reload when the chunk is gone, instead of a blank screen', async () => {
    const reload = vi.spyOn(pageReloader, 'reload').mockResolvedValue(true);
    // Vue warns about the rejected loader; that warning is the point of the test.
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const w = host(
      routeComponent(() =>
        Promise.reject(new Error('Failed to fetch dynamically imported module')),
      ),
    );
    await flushPromises();
    expect(w.get('[role="alert"]').text()).toContain('Reload');
    await w.get('[data-testid="route-reload"]').trigger('click');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('stays and says so when there is no server to reload from', async () => {
    let answer!: (there: boolean) => void;
    const reload = vi
      .spyOn(pageReloader, 'reload')
      .mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const w = host(routeComponent(() => Promise.reject(new Error('gone'))));
    await flushPromises();
    const button = w.get('[data-testid="route-reload"]');
    await button.trigger('click');
    await button.trigger('click');
    expect(reload).toHaveBeenCalledTimes(1);
    expect(button.attributes('aria-busy')).toBe('true');
    expect(w.text()).toContain(en.route.failed);
    answer(false);
    await flushPromises();
    expect(w.get('[role="alert"]').text()).toContain(en.route.silent);
    expect(button.attributes('aria-busy')).toBeUndefined();
    await button.trigger('click');
    expect(reload).toHaveBeenCalledTimes(2);
    // Once the screen has gone, nobody is waiting for a new page.
    const wanted = reload.mock.calls[0]![0]!;
    expect(wanted()).toBe(true);
    w.unmount();
    expect(wanted()).toBe(false);
  });
});

describe('a screen whose chunk is silent', () => {
  it('says so at the limit, offers a reload, and still opens when the chunk comes', async () => {
    vi.useFakeTimers();
    vi.mocked(opens).mockClear();
    try {
      const reload = vi.spyOn(pageReloader, 'reload').mockResolvedValue(true);
      const Page = defineComponent({ setup: () => () => h('p', 'the page') });
      let arrive!: (screen: object) => void;
      const w = host(routeComponent(() => new Promise((resolve) => (arrive = resolve as never))));
      await vi.advanceTimersByTimeAsync(LOADING_DELAY_MS + WAIT_LIMIT_MS - 1);
      expect(w.find('[role="alert"]').exists()).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(w.get('[role="alert"]').text()).toContain(en.route.slow);
      expect(reload).not.toHaveBeenCalled();
      await w.get('[data-testid="route-reload"]').trigger('click');
      expect(reload).toHaveBeenCalledTimes(1);

      // The opening of the app waits for it.
      expect(opens).toHaveBeenCalledOnce();
      arrive({ default: Page, __esModule: true });
      await vi.advanceTimersByTimeAsync(0);
      expect(w.text()).toBe('the page');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('routeForm', () => {
  it('is a new form at every address, and none on the way out', async () => {
    const opened: string[] = [];
    const Form = defineComponent({
      setup() {
        const typed = `form ${opened.push('form')}`;
        return () => h('p', typed);
      },
    });
    const Page = routeForm(() => Promise.resolve({ default: Form, __esModule: true }));
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/new', component: Page },
        { path: '/:id/edit', component: Page },
        { path: '/', component: { template: '<i />' } },
      ],
    });
    await router.push('/new');
    const w = mount(defineComponent({ setup: () => () => h(RouterView) }), {
      global: { plugins: [i18n(), router] },
    });
    await flushPromises();
    expect(w.text()).toBe('form 1');
    await router.push('/a/edit');
    expect(w.text()).toBe('form 2');
    await router.push('/b/edit');
    expect(w.text()).toBe('form 3');
    /* The same record with something more in the address is still the same form. */
    await router.push('/b/edit?unsaved=1');
    expect(w.text()).toBe('form 3');
    await router.push('/');
    await flushPromises();
    expect(opened).toHaveLength(3);
  });
});

describe('isChunkLoadError', () => {
  it('recognises a lazy import that failed in each browser', () => {
    expect(
      isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: /a.js')),
    ).toBe(true);
    expect(isChunkLoadError(new TypeError('error loading dynamically imported module'))).toBe(true);
    expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBe(true);
  });
  it('recognises Safari receiving the HTML fallback instead of a module', () => {
    expect(
      isChunkLoadError(
        new TypeError(
          "'text/html' is not a valid JavaScript MIME type for module script /assets/a.js.",
        ),
      ),
    ).toBe(true);
  });
  it('leaves every other failure alone', () => {
    expect(isChunkLoadError(new Error('boom'))).toBe(false);
    expect(isChunkLoadError('Failed to fetch dynamically imported module')).toBe(false);
  });
});
