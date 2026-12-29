import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import { createI18n } from 'vue-i18n';
import { createWebHistory, type Router } from 'vue-router';
import { LeaveGuard } from '@/shared/forms';
import { createSteadyRouter } from '@/shared/layout/steady-router';
import ru from '../src/locales/ru.json';
import { browserHistory } from './fixtures/browser-history';

/**
 * A form that was started and Back pressed over it faster than the refused move
 * is undone (TASK-186). In a browser the moment is a few milliseconds long, so
 * here the browser is ours and every order of events is made on purpose.
 */
const Screen = defineComponent(() => () => h('p'));
let router: Router;
let browser: ReturnType<typeof browserHistory>;
let written: boolean;
let wait: Promise<void> | undefined;

/** Home, the list, the record and its form, one entry each. */
async function start() {
  browser = browserHistory('/');
  router = createSteadyRouter({
    history: createWebHistory(),
    routes: ['/', '/goals', '/goals/1', '/goals/1/edit', '/plan'].map((path) => ({
      path,
      component: Screen,
    })),
  });
  router.beforeEach(() => wait);
  mount(
    defineComponent(() => () => h(LeaveGuard, { when: () => written })),
    {
      attachTo: document.body,
      global: {
        plugins: [router, createI18n({ legacy: false, locale: 'ru', messages: { ru } })],
      },
    },
  );
  await router.isReady();
  for (const path of ['/goals', '/goals/1', '/goals/1/edit']) await router.push(path);
  written = true;
}
const asks = () => document.querySelectorAll('[data-testid="form-stay"]').length === 1;
const press = async (id: string) => {
  document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!.click();
  await flushPromises();
};
/** Until nothing is on its way: neither a step, nor a look at whether one was lost. */
async function rest() {
  for (let i = 0; i < 40; i += 1) {
    await flushPromises();
    if (browser.arrive()) continue;
    await vi.advanceTimersByTimeAsync(300);
    if (!browser.waiting) return;
  }
  throw new Error('never at rest');
}
const formStands = () => {
  expect(router.currentRoute.value.path).toBe('/goals/1/edit');
  expect(browser.address).toBe('/goals/1/edit');
  expect(browser.depth).toBe(3);
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  written = false;
  wait = undefined;
  await start();
});
afterEach(() => {
  router.options.history.destroy();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('a refused Back', () => {
  it('is undone, asks, and the next one is an answer', async () => {
    browser.person(-1);
    await rest();
    formStands();
    expect(asks()).toBe(true);

    browser.person(-1);
    await rest();
    formStands();
    expect(asks()).toBe(false);
  });

  it('with another right behind it leaves the form at its own address, and is asked about', async () => {
    browser.person(-1);
    await flushPromises();
    /* Before the way back is made. */
    browser.person(-1);
    await rest();
    formStands();
    expect(asks()).toBe(true);

    await press('form-stay');
    browser.person(-1);
    await rest();
    formStands();
    expect(asks()).toBe(true);
    await press('form-leave');
    await rest();
    expect(router.currentRoute.value.path).toBe('/goals/1');
    expect(browser.address).toBe('/goals/1');
  });

  it('is undone though another one took the way back away', async () => {
    browser.person(-1);
    await flushPromises();
    expect(browser.waiting).toBe(1);
    browser.lose();
    await rest();
    formStands();
    expect(asks()).toBe(true);
  });

  it('is undone to the form when a slow guard has let two of them come', async () => {
    let go!: () => void;
    wait = new Promise((resolve) => (go = resolve));
    browser.person(-1);
    browser.person(-1);
    go();
    await rest();
    formStands();
  });

  it('lets a person who answers on the way back leave from the form', async () => {
    browser.person(-1);
    await flushPromises();
    await press('form-leave');
    await rest();
    expect(router.currentRoute.value.path).toBe('/goals/1');
    expect(browser.address).toBe('/goals/1');
    expect(browser.depth).toBe(2);
  });

  it('gives up on a browser that does not go back, and measures the next move from the form', async () => {
    browser.person(-1);
    for (let i = 0; i < 12; i += 1) {
      await flushPromises();
      browser.lose();
      await vi.advanceTimersByTimeAsync(300);
    }
    expect(browser.waiting).toBe(0);
    await press('form-stay');

    browser.person(-1);
    await rest();
    formStands();
    expect(asks()).toBe(true);
  });

  it('does not hold up a screen that is opened meanwhile', async () => {
    browser.person(-1);
    await flushPromises();
    written = false;
    await router.replace('/plan');
    browser.lose();
    await rest();
    expect(browser.address).toBe('/plan');
  });
});

it('goes Back and Forward as far as was asked where nobody minds', async () => {
  written = false;
  browser.person(-1);
  browser.person(-1);
  await rest();
  expect(router.currentRoute.value.path).toBe('/goals');
  router.go(2);
  await rest();
  expect(router.currentRoute.value.path).toBe('/goals/1/edit');
  router.back();
  await rest();
  expect(router.currentRoute.value.path).toBe('/goals/1');
  expect(browser.depth).toBe(2);
});

it('is at the address of the form after any run of Back and Forward', async () => {
  const events = ['back', 'forward', 'arrive', 'lose', 'settle'] as const;
  /* Every run of four of them: 625. */
  for (let run = 0; run < events.length ** 4; run += 1) {
    const names = [0, 1, 2, 3].map((i) => events[Math.floor(run / 5 ** i) % 5]!);
    for (const now of names)
      if (now === 'back') browser.person(-1);
      else if (now === 'forward') browser.person(1);
      else if (now === 'settle') await flushPromises();
      else browser[now]();
    await rest();
    const seen = `${names.join(', ')}: ${browser.address} at ${browser.depth}`;
    expect(seen).toBe(`${names.join(', ')}: /goals/1/edit at 3`);

    if (asks()) await press('form-stay');
    browser.person(-1);
    await rest();
    expect(asks(), `${names.join(', ')}, and Back`).toBe(true);
    await press('form-stay');
  }
}, 30_000);
