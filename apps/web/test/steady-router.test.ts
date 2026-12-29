import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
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
let screen: VueWrapper;
let browser: ReturnType<typeof browserHistory>;
let written: boolean;
let wait: Promise<void> | undefined;

/**
 * The question without its looks: the same two buttons and nothing drawn around
 * them. What `LeaveGuard` does is its own all the same.
 */
const slot = (tag: string) =>
  defineComponent(
    (_, { slots }) =>
      () =>
        h(tag, slots.default?.()),
  );
const plain = {
  AlertDialog: defineComponent(
    (props: { open: boolean }, { slots }) =>
      () =>
        props.open ? slots.default?.() : null,
    { props: ['open'] },
  ),
  AlertDialogContent: slot('div'),
  AlertDialogHeader: slot('div'),
  AlertDialogTitle: slot('p'),
  AlertDialogDescription: slot('p'),
  AlertDialogFooter: slot('div'),
  AlertDialogCancel: slot('button'),
  AlertDialogAction: slot('button'),
};

/** Home, the list, the record and its form, one entry each. */
async function start(stubs = {}) {
  browser = browserHistory('/');
  router = createSteadyRouter({
    history: createWebHistory(),
    routes: ['/', '/goals', '/goals/1', '/goals/1/edit', '/plan'].map((path) => ({
      path,
      component: Screen,
    })),
  });
  router.beforeEach(() => wait);
  screen = mount(
    defineComponent(() => () => h(LeaveGuard, { when: () => written })),
    {
      attachTo: document.body,
      global: {
        plugins: [router, createI18n({ legacy: false, locale: 'ru', messages: { ru } })],
        stubs,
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
/** Longer than the router waits for a step before it takes it for lost. */
const LOOK = 1100;
/** Until nothing is on its way: neither a step, nor a look at whether one was lost. */
async function rest(look = LOOK) {
  for (let i = 0; i < 40; i += 1) {
    await flushPromises();
    if (browser.arrive()) continue;
    await vi.advanceTimersByTimeAsync(look);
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
function end() {
  /* Left behind, the screens of the tests before are drawn into every run of the last one. */
  screen.unmount();
  router.options.history.destroy();
}
afterEach(() => {
  end();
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
    for (let i = 0; i < 20; i += 1) {
      await flushPromises();
      browser.lose();
      await vi.advanceTimersByTimeAsync(LOOK);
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

  it.each(['push', 'replace'] as const)(
    'is over once another screen is opened by %s: the next Back is heard at once',
    async (open) => {
      browser.person(-1);
      await flushPromises();
      browser.lose();
      written = false;
      await router[open]('/plan');
      browser.person(-1);
      await flushPromises();
      expect(router.currentRoute.value.path).toBe(open === 'push' ? '/goals/1' : '/goals');
      expect(browser.address).toBe(router.currentRoute.value.path);
    },
  );

  it('lets a person leave whose way back was lost together with the answer', async () => {
    browser.person(-1);
    await flushPromises();
    await press('form-leave');
    browser.lose();
    await rest();
    expect(router.currentRoute.value.path).toBe('/goals/1');
    expect(browser.address).toBe('/goals/1');
    expect(browser.depth).toBe(2);
  });

  it.each(['made', 'given up for another screen'])(
    'forgets the answer once it is %s',
    async (how) => {
      browser.person(-1);
      await flushPromises();
      await press('form-leave');
      written = false;
      if (how === 'made') await rest();
      await router.push('/plan');
      await router.push('/goals/1/edit');
      browser.lose();
      await rest();
      written = true;

      browser.person(-1);
      await rest();
      expect(router.currentRoute.value.path).toBe('/goals/1/edit');
      expect(browser.address).toBe('/goals/1/edit');
      expect(asks()).toBe(true);
    },
  );
});

/** Enough steps for any run here. */
const each = (ms: number, first = ms) => [first, ...Array<number>(40).fill(ms)];

describe('a way back that is slower than the wait for it', () => {
  /** The screen the form was left for is ahead of it: a step too many has somewhere to go. */
  beforeEach(async () => {
    written = false;
    await router.push('/plan');
    browser.person(-1);
    await flushPromises();
    written = true;
  });
  const back = async (waits: number[]) => {
    browser.takes(...waits);
    browser.person(-1);
    await vi.advanceTimersByTimeAsync(10_000);
  };

  it.each([
    ['once, 300 ms', each(0, 300)],
    ['once, 700 ms', each(0, 700)],
    ['at every step, 300 ms', each(300)],
    ['at every step, 700 ms', each(700)],
  ])('makes no step past the form: %s', async (_, waits) => {
    for (let time = 0; time < 3; time += 1) {
      await back(waits);
      formStands();
      expect(asks()).toBe(true);
      await press('form-stay');
    }
    await back(waits);
    await press('form-leave');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(router.currentRoute.value.path).toBe('/goals/1');
    expect(browser.address).toBe('/goals/1');
    expect(browser.depth).toBe(2);
  });

  /* The second Back comes while the first way back is still to be made. */
  it.each([100, 300, 700].flatMap((ms) => [0, 200].map((pause) => [ms, pause] as const)))(
    'is right after two Backs too: every step %i ms, %i ms between them',
    async (ms, pause) => {
      written = false;
      await router.push('/plan');
      await router.push('/goals');
      browser.person(-2);
      await flushPromises();
      formStands();
      written = true;
      browser.takes(...each(ms));
      browser.person(-1);
      await vi.advanceTimersByTimeAsync(pause);
      browser.person(-1);
      await vi.advanceTimersByTimeAsync(10_000);
      formStands();
      if (asks()) await press('form-stay');
      await back(each(ms));
      formStands();
      expect(asks()).toBe(true);
    },
  );

  it('is undone past the form too where the browser answers after all was given up', async () => {
    browser.person(-1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(browser.waiting).toBeGreaterThan(1);
    browser.arrive();
    browser.arrive();
    expect(browser.address).toBe('/plan');
    browser.lose();
    await rest();
    formStands();
  });

  it('waits as long for a late step where an earlier one was lost not long ago', async () => {
    browser.person(-1);
    await flushPromises();
    browser.lose();
    await vi.advanceTimersByTimeAsync(LOOK);
    browser.arrive();
    await press('form-stay');
    await vi.advanceTimersByTimeAsync(1450);

    await back(each(0, 700));
    formStands();
    expect(asks()).toBe(true);
  });

  it('is asked for twice and hears a Back pressed right after as an answer', async () => {
    browser.person(-1);
    await flushPromises();
    browser.lose();
    await vi.advanceTimersByTimeAsync(LOOK);
    expect(browser.arrive()).toBe(true);
    await flushPromises();
    formStands();

    browser.person(-1);
    await rest();
    formStands();
    expect(asks()).toBe(false);
  });
});

/**
 * What a browser does of itself, with nothing slow about it: the second of two
 * quick steps takes away the way back from the first (TASK-187).
 */
describe('two quick steps over the form', () => {
  /** Two screens ahead of the form, two behind it. */
  beforeEach(async () => {
    written = false;
    await router.push('/plan');
    await router.push('/goals');
    browser.person(-2);
    await flushPromises();
    formStands();
    written = true;
  });
  const twice = async (by: number) => {
    browser.person(by);
    await flushPromises();
    expect(browser.waiting).toBe(1);
    browser.lose();
    browser.person(by);
  };
  const ways = [
    ['Back', -1, '/goals/1'],
    ['Forward', 1, '/plan'],
  ] as const;

  it.each(ways)('%s: are undone with no wait at all', async (_, by) => {
    await twice(by);
    await flushPromises();
    browser.arrive();
    formStands();
    expect(asks()).toBe(true);
  });

  it.each(ways)('%s, and the form is left: a step the other way is made', async (_, by, there) => {
    await twice(by);
    await rest(300);
    await press('form-leave');
    await rest(300);
    expect(router.currentRoute.value.path).toBe(there);
    expect(browser.address).toBe(there);
    written = false;

    browser.person(-by);
    await flushPromises();
    formStands();
  });

  it.each(ways)('%s, and the person stays: a step the other way asks', async (_, by) => {
    await twice(by);
    await rest(300);
    await press('form-stay');
    expect(asks()).toBe(false);

    browser.person(-by);
    await flushPromises();
    expect(asks()).toBe(true);
    await rest(300);
    formStands();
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
  /* The looks of the question are most of the time here, and it is asked more than a thousand times. */
  end();
  written = false;
  await start(plain);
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
