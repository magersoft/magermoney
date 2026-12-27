import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InstancedBufferAttribute, InstancedBufferGeometry, Mesh, Scene } from 'three';
import { placeLayers, reliefBox, type ReliefBody } from '@/shared/relief/layout';
import type { ReliefFrame } from '@/shared/relief/engine';

/** What the last render was asked to draw, by three.js's own rule for how much of it there is room for. */
const drawn = vi.hoisted(() => ({ frames: 0, cut: 0, refuse: false }));
vi.mock('three', async (load) => {
  const three = await load<typeof import('three')>();
  const room = new WeakMap<InstancedBufferGeometry, number>();
  class Renderer {
    domElement: HTMLCanvasElement;
    debug: { onShaderError: (() => void) | null } = { onShaderError: null };
    constructor({ canvas }: { canvas: HTMLCanvasElement }) {
      this.domElement = canvas;
    }
    setClearColor() {}
    setPixelRatio() {}
    setSize() {}
    dispose() {}
    forceContextLoss() {}
    compileAsync() {
      return Promise.resolve();
    }
    render(scene: Scene) {
      if (drawn.refuse) this.debug.onShaderError?.();
      drawn.frames += 1;
      drawn.cut = 0;
      for (const mesh of scene.children as Mesh[]) {
        const geometry = mesh.geometry as InstancedBufferGeometry;
        /* The first render of a geometry settles how many instances it can ever draw. */
        if (!room.has(geometry)) {
          const counts = Object.values(geometry.attributes)
            .filter((a) => 'isInstancedBufferAttribute' in a)
            .map((a) => (a as InstancedBufferAttribute).count);
          room.set(geometry, Math.min(...counts));
        }
        if (Number.isFinite(geometry.instanceCount))
          drawn.cut += Math.max(0, geometry.instanceCount - room.get(geometry)!);
      }
    }
  }
  return { ...three, WebGLRenderer: Renderer };
});

const CODES = ['USD', 'EUR', 'RUB', 'BTC', 'KZT'];
const body = (count: number, height: (month: number) => number = () => 100): ReliefBody => ({
  limit: 700,
  depth: 0,
  months: Array.from({ length: count }, (_, i) => ({
    id: `m${i}`,
    state: i === count - 1 ? ('open' as const) : ('closed' as const),
    january: i % 12 === 0,
    layers: CODES.map((code) => ({ code, value: height(i) })),
  })),
});
const frame = (of: ReliefBody, focus: number | null = null): ReliefFrame => {
  const box = reliefBox(390, 220, of);
  const ground = { l: 0.9, c: 0, h: 0 };
  return {
    count: of.months.length,
    layers: placeLayers(of, box).map((l) => ({ ...l, tint: ground })),
    january: (month) => of.months[month]?.january === true,
    echo: null,
    box,
    focus,
    tall: of.limit * box.perUnit,
    look: { dark: false, ground },
  };
};

let queue: FrameRequestCallback[] = [];
/** Runs the frames the engine asks for, 16 ms each, and says how many it took to rest. */
const settle = (most = 600) => {
  let ran = 0;
  while (queue.length > 0 && ran < most) {
    ran += 1;
    for (const run of queue.splice(0)) run(1000 + ran * 16);
  }
  return ran;
};

async function make() {
  const { ReliefEngine } = await import('@/shared/relief/engine');
  return ReliefEngine.create();
}

beforeEach(() => {
  queue = [];
  drawn.refuse = false;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as never);
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => queue.push(run));
  vi.stubGlobal('cancelAnimationFrame', () => (queue = []));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the engine', () => {
  it('draws every month after a screen with far fewer of them', async () => {
    const engine = (await make())!;
    engine.show(frame(body(12)), 'rest');
    engine.draw();

    engine.clear();
    engine.show(frame(body(120)), 'rest');
    engine.draw();

    expect(drawn.cut).toBe(0);
  });

  it('is not lent where the driver refuses its shaders', async () => {
    drawn.refuse = true;

    expect(await make()).toBeNull();
  });

  it.each([
    ['the first look', null, 'arrive'],
    ['a month being read', 40, 'settle'],
    ['a close', null, 'rise'],
  ] as const)('comes to rest after %s and asks for no more frames', async (_, focus, move) => {
    const engine = (await make())!;
    engine.show(frame(body(120)), 'rest');
    settle();
    engine.show(frame(body(120), focus), move);

    const frames = settle();
    expect(frames).toBeGreaterThan(5);
    expect(frames).toBeLessThan(200);
    expect(queue).toHaveLength(0);
  });

  it('answers a new number with more than its own month, and another currency with nothing extra', async () => {
    const engine = (await make())!;
    const took = (next: ReliefBody) => {
      engine.show(frame(body(120)), 'rest');
      settle();
      engine.show(frame(next), 'settle');
      return settle();
    };

    const one = took(body(120, (i) => (i === 119 ? 80 : 100)));
    const all = took(body(120, () => 80));
    expect(one).toBeGreaterThan(all);

    /* The same new number, and the scale ends lower for it: every height moves, one amount is new. */
    const rescaled = took({ ...body(120, (i) => (i === 119 ? 80 : 100)), limit: 600 });
    expect(rescaled).toBeGreaterThan(all);
  });
});
