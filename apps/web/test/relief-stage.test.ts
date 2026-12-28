import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { h, KeepAlive, nextTick, shallowRef } from 'vue';
import type { ReliefBody } from '@/shared/relief';

const tint = () => ({ l: 0.5, c: 0.1, h: 200 });
const months = [
  { id: '2026-07', state: 'closed' as const, layers: [{ code: null, value: 500 }] },
  { id: '2026-08', state: 'gap' as const, layers: [] },
  {
    id: '2026-09',
    state: 'open' as const,
    layers: [
      { code: 'USD', value: 600 },
      { code: 'EUR', value: 400 },
    ],
  },
];
const body: ReliefBody = { months, limit: 1000, depth: 0 };
const PROPS = {
  body,
  tint,
  ends: { top: '$ 1 000', bottom: '' },
  ticks: [{ month: 0, label: '2026' }],
  label: 'Months',
  says: 'September: $1,000',
};

interface Frame {
  focus: number | null;
  january: (month: number) => boolean;
  layers: { id: string; low: number; high: number }[];
}

/** An engine that records what it was asked to do; the real one is measured in a browser. */
class FakeEngine {
  static made: FakeEngine[] = [];
  static refuse = false;
  /** The scene is on its way for as long as this is not settled. */
  static coming: Promise<void> = Promise.resolve();
  static async create() {
    await FakeEngine.coming;
    if (FakeEngine.refuse) return null;
    const made = new FakeEngine();
    FakeEngine.made.push(made);
    return made;
  }
  canvas = document.createElement('canvas');
  onLost: (() => void) | null = null;
  onRestored: (() => void) | null = null;
  moves: string[] = [];
  awake: boolean | null = null;
  frame: Frame | null = null;
  drawn = 0;
  /** The context is the browser's to take, also while no stage has the engine. */
  lost = false;
  /** As a real canvas: a new size, and a clearing, leave nothing on it until it is drawn again. */
  empty = true;
  resize() {
    this.empty = true;
  }
  draw() {
    this.drawn += 1;
    this.empty = this.lost;
  }
  clear() {
    this.moves.push('clear');
    this.empty = true;
  }
  show(frame: Frame, move: string) {
    this.frame = frame;
    this.moves.push(move);
  }
  setAwake(awake: boolean) {
    this.awake = awake;
  }
}

/** Tells the stage that it is this wide now. */
let resized: ((width: number) => void)[] = [];
let resizeLine: ((width: number, height: number) => void) | undefined;
let seen: ((entries: { isIntersecting: boolean }[]) => void)[] = [];
let reduced = false;
/** Whoever wants to hear that the setting has changed. */
let preferring: ((event: { matches: boolean }) => void)[] = [];
const prefer = async (reduce: boolean) => {
  reduced = reduce;
  for (const tell of preferring) tell({ matches: reduce });
  await flushPromises();
};
/** What the person chose; the stage asks for it itself, no screen has to pass it on. */
let hidden = shallowRef(false);

/** A fresh module graph each time: the engine and the first look are remembered by the app. */
async function stage(props: Record<string, unknown> = {}) {
  vi.resetModules();
  vi.doMock('@/shared/relief/engine', () => ({ ReliefEngine: FakeEngine }));
  const { bindAmountPrivacy } = await import('@magermoney/ui');
  bindAmountPrivacy({
    hidden: () => hidden.value,
    label: () => '',
    reveal: () => '',
    ask: () => {},
  });
  const { ReliefStage } = await import('@/shared/relief');
  const wrapper = mount(ReliefStage, {
    props: { ...PROPS, ...props },
    attachTo: document.body,
  });
  await flushPromises();
  return { wrapper, ReliefStage };
}

async function comeOnScreen(isIntersecting = true) {
  for (const tell of seen) tell([{ isIntersecting }]);
  await flushPromises();
  await vi.advanceTimersByTimeAsync(300);
  await flushPromises();
}

const state = (w: { get: (s: string) => { attributes: (n: string) => string | undefined } }) =>
  w.get('[data-slot="relief-stage"]').attributes('data-state');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  seen = [];
  resized = [];
  resizeLine = undefined;
  reduced = false;
  preferring = [];
  hidden = shallowRef(false);
  FakeEngine.made = [];
  FakeEngine.refuse = false;
  FakeEngine.coming = Promise.resolve();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private tell: (entries: unknown[]) => void) {}
      observe(element: Element) {
        if (element.classList.contains('relief-sample')) {
          resizeLine = (width, height) => this.tell([{ contentRect: { width, height } }]);
          resizeLine(12, 14);
          return;
        }
        const tell = (width: number) =>
          this.tell([{ contentRect: { width, height: width && 216 } }]);
        resized.push(tell);
        tell(390);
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
  /* Not in happy-dom; in a browser it keeps the finger when it leaves the stage. */
  Element.prototype.setPointerCapture = () => {};
  vi.stubGlobal('requestIdleCallback', undefined);
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduce') && reduced,
    media: query,
    addEventListener(_: string, tell: (event: { matches: boolean }) => void) {
      if (query.includes('reduce')) preferring.push(tell);
    },
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));
});
afterEach(() => {
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.doUnmock('@/shared/relief/engine');
});

type Stage = Awaited<ReturnType<typeof stage>>['wrapper'];
const nearFaces = (w: Stage) =>
  w.findAll(
    '.relief-drawing path:not(.relief-side):not(.relief-up):not(.relief-echo):not(.relief-contour)',
  );
const engine = () => FakeEngine.made[0]!;

it('stays awake when it left the screen and came back within one frame', async () => {
  vi.stubGlobal('WebGL2RenderingContext', class {});
  const { wrapper } = await stage();
  await comeOnScreen();
  expect(state(wrapper)).toBe('scene');

  for (const tell of seen) tell([{ isIntersecting: false }, { isIntersecting: true }]);
  await flushPromises();
  expect(engine().awake).toBe(true);
  await comeOnScreen(false);
  expect(engine().awake).toBe(false);
});

describe('the stage without WebGL', () => {
  beforeEach(() => vi.stubGlobal('WebGL2RenderingContext', undefined));

  it('draws the months flat, the empty one empty, and never asks for the scene', async () => {
    const { wrapper } = await stage();
    await comeOnScreen();

    expect(state(wrapper)).toBe('drawing');
    /* One path for each colour: the month known as a total, and two currencies of now. */
    expect(nearFaces(wrapper)).toHaveLength(3);
    expect(wrapper.find('canvas').exists()).toBe(false);
    expect(FakeEngine.made).toHaveLength(0);
  });

  it('is read by the keys and says the month to a screen reader; the picture says nothing', async () => {
    const { wrapper } = await stage();
    const slider = wrapper.get<HTMLInputElement>('input[type="range"]');

    expect(slider.attributes('aria-valuetext')).toBe('September: $1,000');
    await slider.setValue('1');
    expect(wrapper.emitted('read')).toEqual([[1]]);
    expect(wrapper.get('.relief-host').attributes('aria-hidden')).toBe('true');
  });

  it('marks the place being read, also where there is no month', async () => {
    const { wrapper } = await stage({ reading: 1 });

    expect(wrapper.find('.relief-mark').exists()).toBe(true);
  });

  it('shows the closed month at once: there is no scene to raise it', async () => {
    const { wrapper } = await stage({ rise: true, fixed: true, reading: 2 });

    expect(nearFaces(wrapper)).toHaveLength(3);
    expect(wrapper.find('input').exists()).toBe(false);
  });

  it('shows months all alike while amounts are hidden, with no scale, no years and nothing to ask', async () => {
    hidden.value = true;
    const { wrapper } = await stage({ reading: 0 });

    expect(nearFaces(wrapper)).toHaveLength(1);
    expect(wrapper.text()).toBe('');
    expect(wrapper.find('input').exists()).toBe(false);
    expect(wrapper.html()).not.toContain('1,000');
  });

  describe('under a finger', () => {
    /* 390 px, twelve places for three months: the last three, about 28.7 px each, now from 331 on. */
    const point = (w: Stage, type: string, x: number, y: number, over: PointerEventInit = {}) =>
      w.get('[data-slot="relief-stage"]').element.dispatchEvent(
        new PointerEvent(type, {
          clientX: x,
          clientY: y,
          pointerId: 1,
          pointerType: 'touch',
          isPrimary: true,
          bubbles: true,
          ...over,
        }),
      );

    it('reads nothing while the page is scrolled from it', async () => {
      const { wrapper } = await stage();
      point(wrapper, 'pointerdown', 300, 100);
      point(wrapper, 'pointermove', 302, 95);
      point(wrapper, 'pointermove', 306, 88);
      point(wrapper, 'pointermove', 340, 40);
      point(wrapper, 'pointercancel', 340, 40);

      expect(wrapper.emitted('read')).toBeUndefined();
    });

    it('reads nothing where the finger went up the page and came off without a scroll', async () => {
      const { wrapper } = await stage();
      point(wrapper, 'pointerdown', 300, 100);
      point(wrapper, 'pointermove', 303, 80);
      point(wrapper, 'pointerup', 303, 80);

      expect(wrapper.emitted('read')).toBeUndefined();
    });

    it('reads once it has clearly gone along the months', async () => {
      const { wrapper } = await stage();
      point(wrapper, 'pointerdown', 360, 100);
      point(wrapper, 'pointermove', 353, 101);
      expect(wrapper.emitted('read')).toBeUndefined();

      point(wrapper, 'pointermove', 322, 103);
      expect(wrapper.emitted('read')).toEqual([[1]]);
    });

    it('gives back the month that was there when the browser takes the finger away', async () => {
      const { wrapper } = await stage({ reading: 1 });
      point(wrapper, 'pointerdown', 330, 100);
      point(wrapper, 'pointermove', 300, 100);
      expect(wrapper.emitted('read')!.at(-1)).toEqual([0]);

      await wrapper.setProps({ reading: 0 });
      point(wrapper, 'pointercancel', 300, 100);
      expect(wrapper.emitted('read')!.at(-1)).toEqual([1]);
    });

    it('reads a month that was tapped, and at once under a mouse', async () => {
      const { wrapper } = await stage();
      point(wrapper, 'pointerdown', 318, 100);
      expect(wrapper.emitted('read')).toBeUndefined();
      point(wrapper, 'pointerup', 320, 102);
      expect(wrapper.emitted('read')).toEqual([[1]]);

      point(wrapper, 'pointerdown', 300, 100, { pointerType: 'mouse' });
      expect(wrapper.emitted('read')!.at(-1)).toEqual([0]);
    });

    it('does not listen to a second finger', async () => {
      const { wrapper } = await stage();
      point(wrapper, 'pointerdown', 330, 100, { pointerId: 2, isPrimary: false });
      point(wrapper, 'pointerup', 330, 100, { pointerId: 2, isPrimary: false });

      expect(wrapper.emitted('read')).toBeUndefined();
    });
  });

  it('goes back to now on Escape', async () => {
    const { wrapper } = await stage({ reading: 0 });
    await wrapper.get('input').trigger('keydown', { key: 'Escape' });

    expect(wrapper.emitted('read')).toEqual([[2]]);
  });

  it('breaks the ground under a month nobody wrote down, and not under one with nothing on it', async () => {
    const { wrapper } = await stage();
    expect(wrapper.findAll('.relief-zero')).toHaveLength(2);

    const zero = months.map((m) => (m.state === 'gap' ? { ...m, state: 'closed' as const } : m));
    await wrapper.setProps({ body: { ...body, months: zero } });
    expect(wrapper.findAll('.relief-zero')).toHaveLength(1);
  });

  it('leaves light between two years: a side is drawn only where the money fell', async () => {
    const sides = async (after: number) => {
      const at = (id: string, value: number, january = false) => ({
        id,
        state: 'closed' as const,
        january,
        layers: [{ code: null, value }],
      });
      const { wrapper } = await stage({
        body: {
          ...body,
          months: [at('2025-12', 800), at('2026-01', after, true), at('2026-02', 900)],
        },
      });
      const heights = [
        ...wrapper
          .get('.relief-side')
          .attributes('d')!
          .matchAll(/v([\d.]+)/g),
      ];
      return heights.map(([, h]) => Number(h));
    };

    /* Every month higher than the one before: only the last has a side to see. */
    expect(await sides(850)).toHaveLength(1);
    const [cliff, last] = await sides(200);
    expect(cliff! / last!).toBeCloseTo(600 / 900, 2);
  });

  it('draws no shape that is empty, whichever colours have a side to show', async () => {
    const at = (id: string, code: string | null, value: number) => ({
      id,
      state: 'closed' as const,
      january: false,
      layers: [{ code, value }],
    });
    /* Money only rose: of the two colours only the last month's has a side. */
    const { wrapper } = await stage({
      body: { ...body, months: [at('2026-01', null, 700), at('2026-02', 'USD', 900)] },
    });
    const shapes = wrapper.findAll('.relief-drawing path').map((p) => p.attributes('d'));
    expect(shapes.length).toBeGreaterThan(0);
    expect(shapes.filter((d) => !d)).toEqual([]);
  });

  it('draws now in its own colour inside a contour', async () => {
    const { wrapper } = await stage();

    expect(wrapper.findAll('.relief-contour')).toHaveLength(1);
    for (const face of nearFaces(wrapper)) expect(face.attributes('fill-opacity')).toBeUndefined();
  });
});

describe('the stage with WebGL', () => {
  beforeEach(() => vi.stubGlobal('WebGL2RenderingContext', class {}));

  it('redraws with room for larger labels even when the canvas size stays the same', async () => {
    const { wrapper } = await stage();
    await comeOnScreen();
    const zero = () => parseFloat(wrapper.get<HTMLElement>('.relief-zero').element.style.top);
    const before = zero();
    const frames = engine().drawn;
    resizeLine!(24, 28);
    await flushPromises();
    expect(zero()).toBeCloseTo(before - 14);
    expect(wrapper.get<HTMLElement>('.relief-host').element.style.fontSize).toBe('24px');
    expect(engine().drawn).toBe(frames + 1);
    expect(engine().empty).toBe(false);
    resizeLine!(12, 14);
    await flushPromises();
    expect(zero()).toBeCloseTo(before);
  });

  it('stays a drawing until it is on screen, then swaps in one hidden canvas', async () => {
    const { wrapper } = await stage();
    await vi.advanceTimersByTimeAsync(5000);
    expect(state(wrapper)).toBe('drawing');
    expect(FakeEngine.made).toHaveLength(0);

    await comeOnScreen();
    expect(state(wrapper)).toBe('scene');
    expect(wrapper.findAll('canvas')).toHaveLength(1);
    expect(wrapper.get('canvas').element.closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it('keeps the drawing where the engine refuses the device', async () => {
    FakeEngine.refuse = true;
    const { wrapper } = await stage();
    await comeOnScreen();

    expect(state(wrapper)).toBe('drawing');
    expect(nearFaces(wrapper)).toHaveLength(3);
  });

  it('goes back to the drawing when the context is lost, and to the scene when it returns', async () => {
    const { wrapper } = await stage();
    await comeOnScreen();

    engine().onLost!();
    await flushPromises();
    expect(state(wrapper)).toBe('drawing');
    expect(nearFaces(wrapper)).toHaveLength(3);

    engine().onRestored!();
    await flushPromises();
    expect(state(wrapper)).toBe('scene');
    expect(engine().moves.at(-1)).toBe('enter');
  });

  it('stops off screen and wakes when it comes back', async () => {
    await stage();
    await comeOnScreen();
    expect(engine().awake).toBe(true);

    await comeOnScreen(false);
    expect(engine().awake).toBe(false);

    await comeOnScreen(true);
    expect(engine().awake).toBe(true);
  });

  it('only ever rests when motion is reduced', async () => {
    reduced = true;
    const { wrapper } = await stage();
    await comeOnScreen();
    await wrapper.setProps({ reading: 0 });

    expect(new Set(engine().moves)).toEqual(new Set(['clear', 'rest']));
  });

  it('stands still at once when motion is reduced on the way', async () => {
    await stage();
    await comeOnScreen();
    expect(engine().moves.at(-1)).toBe('arrive');
    const drawn = engine().drawn;

    await prefer(true);
    expect(engine().moves.at(-1)).toBe('rest');
    /* Off the screen there is no next frame to do it in. */
    expect(engine().drawn).toBe(drawn + 1);

    await prefer(false);
    expect(engine().moves.at(-1)).toBe('rest');
  });

  it('never gives the drawing up for an empty canvas when the context returns', async () => {
    const { wrapper } = await stage();
    await comeOnScreen();
    engine().lost = true;
    engine().empty = true;
    engine().onLost!();
    await flushPromises();
    /* In the background: nothing will draw it until the person is back. */
    await comeOnScreen(false);

    engine().lost = false;
    engine().onRestored!();
    await flushPromises();
    expect(state(wrapper)).toBe('scene');
    expect(engine().empty).toBe(false);
  });

  it('keeps the drawing of a screen that opened while the context was away', async () => {
    const { wrapper, ReliefStage } = await stage();
    await comeOnScreen();
    wrapper.unmount();
    engine().lost = true;

    const next = mount(ReliefStage, { props: PROPS, attachTo: document.body });
    await flushPromises();
    await comeOnScreen();
    expect(state(next)).toBe('drawing');
    expect(nearFaces(next)).toHaveLength(3);
    await next.setProps({ reading: 0 });
    expect(state(next)).toBe('drawing');

    engine().lost = false;
    engine().onRestored!();
    await flushPromises();
    expect(state(next)).toBe('scene');
    expect(engine().empty).toBe(false);
    next.unmount();
  });

  it('is drawn again in the frame its size changed in', async () => {
    await stage();
    await comeOnScreen();
    await comeOnScreen(false);

    for (const tell of resized) tell(700);
    await flushPromises();
    expect(engine().empty).toBe(false);
  });

  /* The canvas is the app's and goes on to the next screen, or to the next person. */
  it('leaves nothing on the canvas when its screen is left at rest', async () => {
    const { wrapper } = await stage();
    await comeOnScreen();
    await comeOnScreen(false);
    expect(engine().empty).toBe(false);

    wrapper.unmount();
    expect(engine().empty).toBe(true);
    expect(engine().canvas.isConnected).toBe(false);
  });

  describe('put away behind the lock', () => {
    /** As `App.vue` puts the account's app away: out of the document, alive. */
    async function locked() {
      const { ReliefStage, wrapper: first } = await stage();
      first.unmount();
      seen = [];
      resized = [];
      const open = shallowRef(true);
      const wrapper = mount(
        { setup: () => () => h(KeepAlive, null, [open.value ? h(ReliefStage, PROPS) : null]) },
        { attachTo: document.body },
      );
      await flushPromises();
      await comeOnScreen();
      return { wrapper, open };
    }

    it('stops there and then, and keeps nothing on its canvas', async () => {
      const { wrapper, open } = await locked();
      expect(engine().awake).toBe(true);
      expect(engine().empty).toBe(false);

      /* Before any observer has said that the stage is gone. */
      open.value = false;
      await nextTick();
      expect(engine().awake).toBe(false);
      expect(engine().empty).toBe(true);

      /* A late answer, a theme, a month: none of it may put the picture back. */
      for (const tell of resized) tell(0);
      await flushPromises();
      hidden.value = true;
      await flushPromises();
      hidden.value = false;
      engine().onLost!();
      engine().onRestored!();
      await flushPromises();
      expect(engine().empty).toBe(true);
      wrapper.unmount();
    });

    it('is whole again in the frame the lock opens', async () => {
      const { wrapper, open } = await locked();
      open.value = false;
      await nextTick();
      for (const tell of resized) tell(0);
      for (const tell of seen) tell([{ isIntersecting: false }]);
      await flushPromises();
      engine().moves = [];

      open.value = true;
      await nextTick();
      for (const tell of resized) tell(390);
      await flushPromises();
      expect(state(wrapper)).toBe('scene');
      expect(engine().empty).toBe(false);
      /* It stands where it stood: opening the lock is no first look. */
      expect(new Set(engine().moves)).toEqual(new Set(['rest', 'settle']));
      await comeOnScreen();
      expect(engine().awake).toBe(true);
      wrapper.unmount();
    });

    /* A check passed at once: the observers never noticed that the stage was away. */
    it('is whole again also when nobody saw it go', async () => {
      const { wrapper, open } = await locked();
      open.value = false;
      await nextTick();
      open.value = true;
      await nextTick();
      expect(engine().empty).toBe(false);
      expect(engine().awake).toBe(true);
      wrapper.unmount();
    });
  });

  it('looks the years over once, on the first screen of the app', async () => {
    const { ReliefStage } = await stage();
    await comeOnScreen();
    expect(engine().moves).toContain('arrive');

    engine().moves = [];
    mount(ReliefStage, { props: PROPS, attachTo: document.body });
    await flushPromises();
    await comeOnScreen();
    /* Coming back it stands where it stood, and only its light comes up. */
    expect(engine().moves).toContain('enter');
    expect(engine().moves).not.toContain('arrive');
  });

  it('holds the closed month back until the scene raises it, and not for ever', async () => {
    const { wrapper } = await stage({ rise: true, fixed: true, reading: 2 });
    expect(nearFaces(wrapper)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1300);
    expect(nearFaces(wrapper)).toHaveLength(3);

    wrapper.unmount();
    seen = [];
    FakeEngine.made = [];
    await stage({ rise: true, fixed: true, reading: 2 });
    await comeOnScreen();
    expect(engine().moves).toContain('rise');
  });

  describe('while amounts are hidden', () => {
    const alike = (frame: Frame) => {
      expect(new Set(frame.layers.map((l) => `${l.low}-${l.high}`)).size).toBe(1);
      expect(frame.focus).toBeNull();
    };

    it('gives the engine a body with nothing to read off it', async () => {
      hidden.value = true;
      await stage({ reading: 0 });
      await comeOnScreen();

      alike(engine().frame!);
      expect(engine().moves).not.toContain('arrive');
    });

    it('gives it the same picture whatever the money was, and no year to count from', async () => {
      hidden.value = true;
      const seenBy = async (of: ReliefBody) => {
        FakeEngine.made = [];
        seen = [];
        const { wrapper } = await stage({ body: of });
        await comeOnScreen();
        const { january, ...rest } = engine().frame!;
        const shown = { ...rest, years: of.months.filter((_, i) => january(i)).length };
        wrapper.unmount();
        return shown;
      };
      const month = (id: string, layers: ReliefBody['months'][number]['layers']) => ({
        id,
        state: 'closed' as const,
        january: true,
        layers,
      });
      const total = await seenBy({
        limit: 1000,
        depth: 0,
        months: ['a', 'b', 'c'].map((id) => month(id, [{ code: null, value: 900 }])),
      });
      const split = await seenBy({
        limit: 50,
        depth: 20,
        months: [
          month('a', [{ code: null, value: 3 }]),
          month('b', [
            { code: 'USD', value: 30 },
            { code: 'EUR', value: 12 },
          ]),
          month('c', [{ code: 'RUB', value: -15 }]),
        ],
      });

      expect(split).toEqual(total);
      expect(split.years).toBe(0);
    });

    it('is hidden from the very next frame: the old body is dropped, not faded', async () => {
      const { wrapper } = await stage({ reading: 0 });
      await comeOnScreen();
      engine().moves = [];
      const drawn = engine().drawn;

      /* Not awaited: this is what the engine has before anything is flushed. */
      hidden.value = true;
      const flushed = nextTick();
      await Promise.resolve();
      expect(engine().moves.slice(0, 2)).toEqual(['clear', 'rest']);
      expect(engine().drawn).toBe(drawn + 1);
      alike(engine().frame!);
      await flushed;
      alike(engine().frame!);
      expect(wrapper.text()).toBe('');
    });

    it('gives nothing to a scene that arrives after the amounts were hidden', async () => {
      let arrive!: () => void;
      FakeEngine.coming = new Promise((resolve) => (arrive = resolve));
      const { wrapper } = await stage({ reading: 0, rise: true });
      await comeOnScreen();
      expect(FakeEngine.made).toHaveLength(0);

      hidden.value = true;
      await flushPromises();
      arrive();
      await flushPromises();
      expect(state(wrapper)).toBe('scene');
      alike(engine().frame!);
      /* Not raised: it stands at once, and only the light comes up. */
      expect(engine().moves).toEqual(['clear', 'enter']);
    });

    it('draws the same when the amounts change while they are hidden', async () => {
      hidden.value = true;
      const { wrapper } = await stage();
      await comeOnScreen();
      const before = JSON.stringify(engine().frame);
      await wrapper.setProps({
        body: { ...body, months: [...months].reverse(), limit: 77 },
        ends: { top: '$ 77', bottom: '' },
        only: 'USD',
        reading: 1,
      });
      await flushPromises();
      expect(JSON.stringify(engine().frame)).toBe(before);
      expect(wrapper.text()).toBe('');
    });

    it('stays hidden through a lost context and a return from the background', async () => {
      const { wrapper } = await stage();
      await comeOnScreen();
      hidden.value = true;
      await flushPromises();

      engine().onLost!();
      await flushPromises();
      expect(nearFaces(wrapper)).toHaveLength(1);
      expect(wrapper.text()).toBe('');

      engine().onRestored!();
      await flushPromises();
      alike(engine().frame!);

      await comeOnScreen(false);
      await comeOnScreen(true);
      alike(engine().frame!);
    });
  });

  it('has one engine for every stage: the newest holds it, the other returns to its drawing', async () => {
    const { wrapper, ReliefStage } = await stage();
    await comeOnScreen();
    const second = mount(ReliefStage, { props: PROPS, attachTo: document.body });
    await flushPromises();
    await comeOnScreen();

    expect(FakeEngine.made).toHaveLength(1);
    expect(state(second)).toBe('scene');
    expect(state(wrapper)).toBe('drawing');
    expect(document.querySelectorAll('canvas')).toHaveLength(1);
  });
});
