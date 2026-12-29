import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, KeepAlive, nextTick, shallowRef } from 'vue';
import { createI18n } from 'vue-i18n';
import { CurrencyRegistry, Money } from '@magermoney/domain';
import ru from '../src/locales/ru.json';
import type { VesselView } from '../src/modules/dashboard/application/vessel';

const USD = CurrencyRegistry.sample().get('USD')._unsafeUnwrap();
const usd = (amount: string) => Money.of(amount, USD);

const VIEW: VesselView = {
  kind: 'fact',
  state: 'ok',
  headline: 'free',
  amount: usd('300'),
  until: null,
  level: 0.8,
  charges: 0.5,
  today: 0.7,
  gap: false,
  labels: [
    { id: 'plan', at: 1, amount: usd('1000') },
    { id: 'charges', at: 0.25, amount: usd('500') },
  ],
  period: null,
  pace: null,
  yearly: null,
  usual: null,
  uneven: [],
  untilToday: false,
  perDay: null,
  payToday: [],
  payEarly: [],
  pay: 'known',
  dueToday: false,
  paceOn: null,
};
/** As `vesselView` gives it while amounts are hidden: one level for everybody. */
const HIDDEN: VesselView = { ...VIEW, state: 'hidden', level: 0.55, charges: 0, today: null };

interface Body {
  level: number;
  charges: number;
}

/** A scene that records what it was asked to do; the real one is measured in a browser. */
class FakeScene {
  static made: FakeScene[] = [];
  static refuse = false;
  /** The file is on its way for as long as this is not settled. */
  static coming: Promise<void> = Promise.resolve();
  static async create() {
    await FakeScene.coming;
    if (FakeScene.refuse) return null;
    const made = new FakeScene();
    FakeScene.made.push(made);
    return made;
  }
  canvas = document.createElement('canvas');
  onLost: (() => void) | null = null;
  onRestored: (() => void) | null = null;
  moves: string[] = [];
  splashes = 0;
  awake: boolean | null = null;
  body: Body | null = null;
  lost = false;
  /** As a real canvas: a new size, and a clearing, leave nothing on it until it is drawn again. */
  empty = true;
  resize() {
    this.empty = true;
  }
  draw() {
    this.empty = this.lost || !this.body;
  }
  clear() {
    this.moves.push('clear');
    this.body = null;
    this.empty = true;
  }
  show(body: Body, move: string) {
    this.body = body;
    this.moves.push(move);
  }
  splash() {
    this.splashes += 1;
  }
  setAwake(awake: boolean) {
    this.awake = awake;
  }
}

let seen: ((entries: { isIntersecting: boolean }[]) => void)[] = [];
let resized: ((width: number) => void)[] = [];
let reduced = false;
let hidden = shallowRef(false);

/** A fresh module graph each time: the scene and the pouring are remembered by the app. */
async function figure() {
  vi.resetModules();
  vi.doMock('@/modules/dashboard/scene', () => ({ VesselScene: FakeScene }));
  const { bindAmountPrivacy } = await import('@magermoney/ui');
  bindAmountPrivacy({
    hidden: () => hidden.value,
    label: () => '',
    reveal: () => '',
    ask: () => {},
  });
  const { default: VesselFigure } = await import('@/modules/dashboard/ui/VesselFigure.vue');
  const i18n = createI18n({ legacy: false, locale: 'ru', messages: { ru } });
  const open = (view = VIEW) =>
    mount(VesselFigure, {
      props: { view },
      attachTo: document.body,
      global: { plugins: [i18n] },
    });
  const wrapper = open(hidden.value ? HIDDEN : VIEW);
  await flushPromises();
  return { wrapper, open, i18n, VesselFigure };
}
async function comeOnScreen(isIntersecting = true, ms = 300) {
  for (const tell of seen) tell([{ isIntersecting }]);
  await flushPromises();
  await vi.advanceTimersByTimeAsync(ms);
  await flushPromises();
}

type Figure = Awaited<ReturnType<typeof figure>>['wrapper'];
const isLit = (w: Figure) => w.get('.vessel-glass').attributes('data-lit') !== undefined;
const glass = (w: Figure) => w.find('.vessel-body').exists();
const liquid = (w: Figure) => w.find('.vessel-surface').exists();
const scene = () => FakeScene.made[0]!;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  seen = [];
  resized = [];
  reduced = false;
  hidden = shallowRef(false);
  FakeScene.made = [];
  FakeScene.refuse = false;
  FakeScene.coming = Promise.resolve();
  /* The tokens live in a style sheet, which is not here; the scene reads them off the page. */
  vi.stubGlobal('getComputedStyle', () => ({
    fontSize: '16px',
    getPropertyValue: (name: string) => (name.startsWith('--mm-') ? 'oklch(80% 0.1 200)' : ''),
  }));
  vi.stubGlobal('WebGL2RenderingContext', class {});
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private tell: (entries: unknown[]) => void) {}
      observe(element: Element) {
        const letters = element.classList.contains('vessel-sample');
        const tell = (width: number) => this.tell([{ contentRect: { width, height: 246 } }]);
        if (!letters) resized.push(tell);
        tell(letters ? 16 : 186);
      }
      disconnect() {}
    },
  );
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(tell: (entries: { isIntersecting: boolean }[]) => void) {
        seen.push(tell);
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('requestIdleCallback', undefined);
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduce') && reduced,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));
});
afterEach(() => {
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.doUnmock('@/modules/dashboard/scene');
});

describe('the vessel without the scene', () => {
  it('is drawn full at once, and asks for nothing, where there is no WebGL', async () => {
    vi.stubGlobal('WebGL2RenderingContext', undefined);
    const { wrapper } = await figure();
    expect(liquid(wrapper)).toBe(true);
    await comeOnScreen();

    expect(isLit(wrapper)).toBe(false);
    expect(liquid(wrapper)).toBe(true);
    expect(FakeScene.made).toHaveLength(0);
  });

  it('stays the drawing where the device refuses the scene', async () => {
    FakeScene.refuse = true;
    const { wrapper } = await figure();
    await comeOnScreen(true, 1000);

    expect(isLit(wrapper)).toBe(false);
    expect(liquid(wrapper)).toBe(true);
    expect(wrapper.find('canvas').exists()).toBe(false);
  });

  it('does not hold the money back for a scene that is late', async () => {
    let arrive = () => {};
    FakeScene.coming = new Promise((done) => (arrive = done));
    const { wrapper } = await figure();
    /* The glass is there from the first frame; only the money waits, and the names do not. */
    expect(glass(wrapper)).toBe(true);
    expect(liquid(wrapper)).toBe(false);
    expect(wrapper.text()).toMatch(/1\s000/);
    await comeOnScreen(true, 800);
    expect(liquid(wrapper)).toBe(true);

    arrive();
    await flushPromises();
    expect(isLit(wrapper)).toBe(true);
    expect(scene().moves).not.toContain('pour');
    expect(scene().empty).toBe(false);
  });
});

describe('the vessel with the scene', () => {
  it('is filled once after a cold start, and the next time stands full', async () => {
    const { wrapper, open } = await figure();
    await comeOnScreen();
    expect(isLit(wrapper)).toBe(true);
    expect(scene().moves.at(-1)).toBe('pour');
    expect(scene().body).toMatchObject({ level: 0.8, charges: 0.5 });
    expect(wrapper.findAll('[aria-hidden="true"] canvas')).toHaveLength(1);

    wrapper.unmount();
    expect(scene().empty).toBe(true);
    seen = [];
    const again = open();
    await flushPromises();
    expect(liquid(again)).toBe(true);
    await comeOnScreen();
    expect(isLit(again)).toBe(true);
    expect(scene().moves.at(-1)).toBe('rest');
    expect(FakeScene.made).toHaveLength(1);
  });

  it('settles to new numbers, and only stands still where motion is reduced', async () => {
    const { wrapper } = await figure();
    await comeOnScreen();
    await wrapper.setProps({ view: { ...VIEW, level: 0.6 } });
    expect(scene().moves.at(-1)).toBe('settle');
    expect(scene().body).toMatchObject({ level: 0.6 });
    wrapper.unmount();

    FakeScene.made = [];
    reduced = true;
    seen = [];
    const { wrapper: still } = await figure();
    expect(liquid(still)).toBe(true);
    await comeOnScreen();
    await still.setProps({ view: { ...VIEW, level: 0.6 } });
    expect(new Set(scene().moves)).toEqual(new Set(['clear', 'rest']));
    expect(scene().empty).toBe(false);
    still.get('.vessel-glass').element.dispatchEvent(new PointerEvent('pointerdown'));
    expect(scene().splashes).toBe(0);
  });

  it('sleeps off the screen and in a hidden tab', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const { wrapper } = await figure();
    await comeOnScreen();
    expect(scene().awake).toBe(true);

    await comeOnScreen(false);
    expect(scene().awake).toBe(false);
    await comeOnScreen();
    expect(scene().awake).toBe(true);

    visibility.mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    await nextTick();
    expect(scene().awake).toBe(false);
    visibility.mockRestore();
    wrapper.unmount();
  });

  it('goes back to the drawing when the context is lost, and to the scene when it returns', async () => {
    const { wrapper } = await figure();
    await comeOnScreen();
    scene().lost = true;
    scene().onLost!();
    await nextTick();
    expect(isLit(wrapper)).toBe(false);
    expect(liquid(wrapper)).toBe(true);

    scene().lost = false;
    scene().onRestored!();
    await nextTick();
    expect(isLit(wrapper)).toBe(true);
    expect(scene().empty).toBe(false);
  });

  it('is drawn again in the frame its size changed in', async () => {
    await figure();
    await comeOnScreen();
    for (const tell of resized) tell(150);
    await nextTick();
    expect(scene().empty).toBe(false);
  });
});

describe('what the scene may not give away', () => {
  it('is wiped before the next frame when amounts are hidden, and then shows what everybody has', async () => {
    const { wrapper } = await figure();
    await comeOnScreen();
    hidden.value = true;
    expect(scene().empty).toBe(true);
    expect(scene().body).toBeNull();

    await wrapper.setProps({ view: HIDDEN });
    expect(scene().body).toMatchObject({ level: 0.55, charges: 0 });
    expect(scene().moves.at(-1)).toBe('rest');
    expect(scene().empty).toBe(false);
  });

  it('is not poured, nor held back, while amounts are hidden', async () => {
    hidden.value = true;
    const { wrapper } = await figure();
    expect(liquid(wrapper)).toBe(true);
    await comeOnScreen();
    expect(scene().moves).not.toContain('pour');
  });

  it('is empty and asleep behind the lock, and full again after it', async () => {
    const { wrapper, VesselFigure, i18n } = await figure();
    wrapper.unmount();
    seen = [];
    const open = shallowRef(true);
    const Lock = defineComponent(
      () => () => h(KeepAlive, () => (open.value ? h(VesselFigure, { view: VIEW }) : null)),
    );
    const app = mount(Lock, { attachTo: document.body, global: { plugins: [i18n] } });
    await flushPromises();
    await comeOnScreen();
    expect(scene().empty).toBe(false);

    open.value = false;
    await nextTick();
    expect(document.querySelector('canvas')).toBeNull();
    expect(scene().empty).toBe(true);
    expect(scene().awake).toBe(false);

    open.value = true;
    await nextTick();
    expect(scene().empty).toBe(false);
    expect(scene().awake).toBe(true);
    app.unmount();
  });
});
