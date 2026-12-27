import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShaftBody } from '@/shared/shaft';
import { sinceCloseBody } from '../src/shared/shaft/since-close-body';

const tint = { l: 0.5, c: 0.1, h: 200 };
const body: ShaftBody = {
  kind: 'shares',
  discs: [
    { id: 'USD', weight: 6, tint },
    { id: 'BTC', weight: 4, tint, knurled: true },
  ],
};
/** A month being closed: it grew, and what was put aside is still to be pressed on. */
const closing = sinceCloseBody({ before: 100, saved: 5, rates: -1, closed: true });

/** An engine that records what it was asked to do; the real one is measured in a browser. */
class FakeEngine {
  static made: FakeEngine[] = [];
  static refuse = false;
  static create() {
    if (FakeEngine.refuse) return Promise.resolve(null);
    const made = new FakeEngine();
    FakeEngine.made.push(made);
    return Promise.resolve(made);
  }
  canvas = document.createElement('canvas');
  onLost: (() => void) | null = null;
  onRestored: (() => void) | null = null;
  moves: string[] = [];
  awake: boolean | null = null;
  frame: { discs: { id: string }[] } | null = null;
  resize() {}
  draw() {}
  clear() {}
  point() {}
  show(frame: { discs: { id: string }[] }, move: { kind: string }) {
    this.frame = frame;
    this.moves.push(move.kind);
  }
  setAwake(awake: boolean) {
    this.awake = awake;
  }
}

let seen: ((entries: { isIntersecting: boolean }[]) => void)[] = [];
let reduced = false;

/** A fresh module graph each time: the engine and the first look are remembered by the app. */
async function stage(props: Record<string, unknown> = {}) {
  vi.resetModules();
  vi.doMock('@/shared/shaft/engine', () => ({ ShaftEngine: FakeEngine }));
  const { ShaftStage } = await import('@/shared/shaft');
  const wrapper = mount(ShaftStage, { props: { body, ...props }, attachTo: document.body });
  await flushPromises();
  return { wrapper, ShaftStage };
}

async function comeOnScreen(isIntersecting = true) {
  for (const tell of seen) tell([{ isIntersecting }]);
  await flushPromises();
  await vi.advanceTimersByTimeAsync(300);
  await flushPromises();
}

const state = (w: { get: (s: string) => { attributes: (n: string) => string | undefined } }) =>
  w.get('[data-slot="shaft-stage"]').attributes('data-state');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  seen = [];
  reduced = false;
  FakeEngine.made = [];
  FakeEngine.refuse = false;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private tell: (entries: unknown[]) => void) {}
      observe() {
        this.tell([{ contentRect: { width: 390, height: 216 } }]);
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
  vi.restoreAllMocks();
  vi.doUnmock('@/shared/shaft/engine');
});

describe('the stage without WebGL', () => {
  beforeEach(() => vi.stubGlobal('WebGL2RenderingContext', undefined));

  it('draws the body flat, one mark for each disc, and never asks for the scene', async () => {
    const { wrapper } = await stage();
    await comeOnScreen();

    expect(state(wrapper)).toBe('drawing');
    expect(wrapper.findAll('[data-disc]').map((d) => d.attributes('data-disc'))).toEqual([
      'USD',
      'BTC',
    ]);
    expect(wrapper.find('canvas').exists()).toBe(false);
    expect(FakeEngine.made).toHaveLength(0);
  });

  it('says nothing to a screen reader and holds no text to leak', async () => {
    const { wrapper } = await stage();

    expect(wrapper.get('[data-slot="shaft-stage"]').attributes('aria-hidden')).toBe('true');
    expect(wrapper.text()).toBe('');
  });

  it('presses the closed month on by itself', async () => {
    const { wrapper } = await stage({ body: closing, press: true });

    expect(wrapper.get('[data-disc="saved"]').attributes('data-press')).toBe('play');
    expect(wrapper.get('[data-disc="mark"]').attributes('data-press')).toBeUndefined();
  });

  it('shows equal discs while amounts are hidden', async () => {
    const { wrapper } = await stage({ masked: true });
    const widths = wrapper
      .findAll<HTMLElement>('[data-disc]')
      .map((d) => parseFloat(d.element.style.width));

    expect(widths[0]).toBeCloseTo(widths[1]!, 6);
  });
});

describe('the stage with WebGL', () => {
  beforeEach(() => vi.stubGlobal('WebGL2RenderingContext', class {}));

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
    const { wrapper } = await stage({ body: closing, press: true });
    await comeOnScreen();

    expect(state(wrapper)).toBe('drawing');
    expect(wrapper.get('[data-disc="saved"]').attributes('data-press')).toBe('play');
  });

  it('goes back to the drawing when the context is lost, and to the scene when it returns', async () => {
    const { wrapper } = await stage();
    await comeOnScreen();

    FakeEngine.made[0]!.onLost!();
    await flushPromises();
    expect(state(wrapper)).toBe('drawing');
    expect(wrapper.findAll('[data-disc]')).toHaveLength(2);

    FakeEngine.made[0]!.onRestored!();
    await flushPromises();
    expect(state(wrapper)).toBe('scene');
  });

  it('stops off screen and wakes when it comes back', async () => {
    await stage();
    await comeOnScreen();
    expect(FakeEngine.made[0]!.awake).toBe(true);

    await comeOnScreen(false);
    expect(FakeEngine.made[0]!.awake).toBe(false);

    await comeOnScreen(true);
    expect(FakeEngine.made[0]!.awake).toBe(true);
  });

  it('only ever rests when motion is reduced', async () => {
    reduced = true;
    const { wrapper } = await stage({ body: closing, press: true });
    await comeOnScreen();
    await wrapper.setProps({ active: 'saved' });

    expect(new Set(FakeEngine.made[0]!.moves)).toEqual(new Set(['rest']));
  });

  it('presses the closed month on, and does not wait for the scene for ever', async () => {
    const { wrapper } = await stage({ body: closing, press: true });
    expect(wrapper.get('[data-disc="saved"]').attributes('data-press')).toBe('waiting');

    await vi.advanceTimersByTimeAsync(1300);
    expect(wrapper.get('[data-disc="saved"]').attributes('data-press')).toBe('play');
  });

  it('gives the engine a body with nothing to read off it while amounts are hidden', async () => {
    await stage({ masked: true });
    await comeOnScreen();

    expect(FakeEngine.made[0]!.frame!.discs.map((d) => d.id)).toEqual(['BTC', 'USD']);
  });

  it('has one engine for every stage: the newest holds it, the other returns to its drawing', async () => {
    const { wrapper, ShaftStage } = await stage();
    await comeOnScreen();
    const second = mount(ShaftStage, { props: { body }, attachTo: document.body });
    await flushPromises();
    await comeOnScreen();

    expect(FakeEngine.made).toHaveLength(1);
    expect(state(second)).toBe('scene');
    expect(state(wrapper)).toBe('drawing');
    expect(document.querySelectorAll('canvas')).toHaveLength(1);
  });
});
