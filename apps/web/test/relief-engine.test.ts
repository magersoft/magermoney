import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  Scene,
  ShaderMaterial,
} from 'three';
import { placeLayers, reliefBox, spreadMonths, type ReliefBody } from '@/shared/relief/layout';
import type { ReliefFrame } from '@/shared/relief/engine';

/** What the last render was asked to draw, by three.js's own rule for how much of it there is room for. */
const drawn = vi.hoisted(() => ({
  frames: 0,
  cut: 0,
  refuse: false,
  lost: false,
  wiped: false,
  scene: null as Scene | null,
}));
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
    getContext() {
      return { isContextLost: () => drawn.lost };
    }
    clear() {
      drawn.wiped = true;
    }
    render(scene: Scene) {
      drawn.wiped = false;
      if (drawn.refuse) this.debug.onShaderError?.();
      drawn.frames += 1;
      drawn.scene = scene;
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
    palette: [],
  };
};

/** The blocks as the last frame drew them: where each stands, how lit it is, and how high the sun is. */
const picture = () => {
  const { geometry, material } = drawn.scene!.children.at(-1) as Mesh<
    InstancedBufferGeometry,
    ShaderMaterial
  >;
  const rows = (name: string) => {
    const a = geometry.getAttribute(name).array;
    return Array.from({ length: geometry.instanceCount }, (_, i) => [...a.slice(i * 4, i * 4 + 4)]);
  };
  return {
    sun: material.uniforms.sun!.value as number,
    place: rows('place'),
    lit: rows('look').map(([lit]) => lit!),
    warm: rows('light').map(([, , warm]) => warm!),
  };
};

let queue: FrameRequestCallback[] = [];
let clock = 1000;
/** Runs the frames the engine asks for, 16 ms each, and says how many it took to rest. */
const settle = (most = 600) => {
  let ran = 0;
  while (queue.length > 0 && ran < most) {
    ran += 1;
    clock += 16;
    for (const run of queue.splice(0)) run(clock);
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
  drawn.lost = false;
  drawn.wiped = false;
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

  it('leaves nothing on the canvas and no frame to come once it is cleared', async () => {
    const engine = (await make())!;
    engine.show(frame(body(120)), 'arrive');
    settle(3);
    expect(queue).toHaveLength(1);
    expect(drawn.wiped).toBe(false);

    engine.clear();
    expect(queue).toHaveLength(0);
    expect(drawn.wiped).toBe(true);
    /* Coming back on screen with nothing given to it is no reason to draw. */
    engine.setAwake(false);
    engine.setAwake(true);
    engine.draw();
    expect(queue).toHaveLength(0);
    expect(drawn.wiped).toBe(true);
  });

  it('says while the browser has its context, whoever holds it', async () => {
    const engine = (await make())!;
    expect(engine.lost).toBe(false);
    drawn.lost = true;
    expect(engine.lost).toBe(true);
  });

  it('is not lent where the driver refuses its shaders', async () => {
    drawn.refuse = true;

    expect(await make()).toBeNull();
  });

  it.each([
    ['the first look', null, 'arrive'],
    ['coming back to a screen', null, 'enter'],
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

  it('comes back to a screen as the drawing was, and only then lights it', async () => {
    const engine = (await make())!;
    engine.show(frame(body(120)), 'enter');
    engine.draw();
    const taken = picture();
    settle();
    const lit = picture();

    expect(taken.sun).toBe(0);
    expect(lit.sun).toBe(1);
    expect(taken.place).toEqual(lit.place);
  });

  it('stands lit in one frame where nothing may move', async () => {
    const engine = (await make())!;
    engine.show(frame(body(120)), 'rest');

    expect(settle()).toBe(1);
    expect(picture().sun).toBe(1);
  });

  it('lights the month under a moving finger in the frame it comes to it', async () => {
    const engine = (await make())!;
    engine.show(frame(body(120)), 'rest');
    settle();
    /* A month a frame: the finger never waits for the light. */
    for (let month = 60; month < 70; month += 1) {
      engine.show(frame(body(120), month), 'settle');
      settle(1);
      const { lit, warm } = picture();
      const under = (of: number[]) => of.slice(month * CODES.length, (month + 1) * CODES.length);
      expect(under(lit)).toEqual(CODES.map(() => 1));
      expect(under(warm)).toEqual(CODES.map(() => 1));
    }
  });

  it('keeps the lit month under a finger that goes a month a frame', async () => {
    const engine = (await make())!;
    engine.show(frame(body(120)), 'rest');
    settle();
    const { box, january } = frame(body(120));
    for (let month = 30; month < 60; month += 1) {
      engine.show(frame(body(120), month), 'settle');
      settle(1);
      if (month < 34) continue;
      const finger = spreadMonths(120, box, month, 1, january)[month]!.x;
      expect(Math.abs(picture().place[month * CODES.length]![0]! - finger)).toBeLessThan(6);
    }
    /* And it ends where the drawing has it, with nothing left to move. */
    expect(settle()).toBeLessThan(200);
    expect(picture().place[59 * CODES.length]![0]).toBeCloseTo(
      spreadMonths(120, box, 59, 1, january)[59]!.x,
      1,
    );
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
