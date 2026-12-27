/**
 * The WebGL half of the relief: everything that needs Three.js, and the only
 * file allowed to import it. It is reached by a dynamic import alone
 * (`../loan.ts`), so none of it is in the entry chunk.
 *
 * Two draw calls: the layers and their shade on the table, both instanced. It
 * draws a frame when something changed and then stops: no loop runs while the
 * body rests, while the tab is hidden or while the stage is off screen.
 */
import {
  BufferAttribute,
  Camera,
  CustomBlending,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { spreadMonths, type PlacedLayer, type ReliefBox, type ReliefTint } from '../layout';
import { linearRgb } from './colour';
import { FLOOR_FRAGMENT, FLOOR_VERTEX, LAYER_FRAGMENT, LAYER_VERTEX } from './shaders';
import { SEAT, SETTLE, Spring } from './spring';

export interface ReliefFrame {
  /** How many months stand across the stage. */
  count: number;
  layers: readonly (PlacedLayer & { tint: ReliefTint })[];
  /** The first month of a year: a cut is left before it. */
  january: (month: number) => boolean;
  /** Px each month stands in all, while one currency is taken out; null otherwise. */
  echo: readonly number[] | null;
  box: ReliefBox;
  /** The month being read, or null: then the whole body is lit. */
  focus: number | null;
  /** Px between the engraved lines of the scale. */
  grid: number;
  look: { dark: boolean; ground: ReliefTint };
}

/**
 * `rest` jumps, `settle` moves there. `arrive` is the first look: a light and
 * an opening run through the years and stop at now, and the latest month grows
 * from where the last close left it. `rise` is the close: the month being read
 * comes up from the ground into its place, and nothing else moves.
 */
export type ReliefMove = 'rest' | 'settle' | 'arrive' | 'rise';

interface Bed {
  low: Spring;
  high: Spring;
  lit: Spring;
  layer: ReliefFrame['layers'][number];
  rgb: [number, number, number];
  leaving: boolean;
}

/** The three faces of a block that can be seen: near, upper, right. */
function blockGeometry(): InstancedBufferGeometry {
  const quads: [corners: number[][], face: number[]][] = [
    [
      [
        [-1, 0, 0],
        [1, 0, 0],
        [1, 1, 0],
        [-1, 1, 0],
      ],
      [1, 0, 0],
    ],
    [
      [
        [-1, 1, 0],
        [1, 1, 0],
        [1, 1, 1],
        [-1, 1, 1],
      ],
      [0, 1, 0],
    ],
    [
      [
        [1, 0, 0],
        [1, 0, 1],
        [1, 1, 1],
        [1, 1, 0],
      ],
      [0, 0, 1],
    ],
  ];
  const position: number[] = [];
  const face: number[] = [];
  const index: number[] = [];
  quads.forEach(([corners, f], q) => {
    for (const c of corners) {
      position.push(...c);
      face.push(...f);
    }
    index.push(q * 4, q * 4 + 1, q * 4 + 2, q * 4, q * 4 + 2, q * 4 + 3);
  });
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  geometry.setAttribute('face', new BufferAttribute(new Float32Array(face), 3));
  geometry.setIndex(index);
  return geometry;
}

function floorGeometry(): InstancedBufferGeometry {
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute(
    'position',
    new BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]), 3),
  );
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  return geometry;
}

export class ReliefEngine {
  readonly canvas: HTMLCanvasElement;
  /** The browser took the context away; the stage goes back to the drawing. */
  onLost: (() => void) | null = null;
  /** The browser gave it back, and three.js has rebuilt its side of it. */
  onRestored: (() => void) | null = null;

  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  /** Never read: the shader places everything in px itself. */
  private readonly camera = new Camera();
  private readonly blocks = blockGeometry();
  private readonly floor = floorGeometry();
  private room = 0;
  private place!: InstancedBufferAttribute;
  private tint!: InstancedBufferAttribute;
  private look!: InstancedBufferAttribute;
  private readonly uniforms = {
    stage: { value: new Vector2(1, 1) },
    zero: { value: 0 },
    lean: { value: new Vector2() },
    lamp: { value: new Vector2(0, 1) },
    reach: { value: 100 },
    dark: { value: 0 },
    ground: { value: new Vector3() },
    grid: { value: 1000 },
    tall: { value: 1 },
    spread: { value: 14 },
  };
  private readonly beds = new Map<string, Bed>();
  private readonly echoes: Spring[] = [];
  private readonly focus = new Spring(0, 0.004, { omega: 20, zeta: 1 });
  private readonly open = new Spring(0, 0.002, { omega: 14, zeta: 1 });
  private frame: ReliefFrame | null = null;
  private raf = 0;
  private last = 0;
  private awake = true;

  private constructor(canvas: HTMLCanvasElement, context: WebGL2RenderingContext) {
    this.renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true });
    this.renderer.setClearColor(0x000000, 0);
    this.canvas = this.renderer.domElement;
    this.reserve(256);
    const floor = new Mesh(
      this.floor,
      new ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: FLOOR_VERTEX,
        fragmentShader: FLOOR_FRAGMENT,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: CustomBlending,
        blendSrc: OneFactor,
        blendDst: OneMinusSrcAlphaFactor,
      }),
    );
    const blocks = new Mesh(
      this.blocks,
      new ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: LAYER_VERTEX,
        fragmentShader: LAYER_FRAGMENT,
        transparent: true,
      }),
    );
    floor.renderOrder = 0;
    blocks.renderOrder = 1;
    /* The vertices are placed in the shader, so the bounds three.js would cull by mean nothing. */
    floor.frustumCulled = false;
    blocks.frustumCulled = false;
    this.scene.add(floor, blocks);
    this.canvas.addEventListener('webglcontextlost', this.lost);
    this.canvas.addEventListener('webglcontextrestored', this.restored);
  }

  /**
   * An engine with its shaders built, or `null` where the device cannot draw it
   * well. The context is asked for here rather than by three.js, which reports a
   * refusal as an error in the console; here it is an answer. A device that
   * would draw in software says no as well: the flat drawing is better than a
   * warm phone.
   */
  static async create(): Promise<ReliefEngine | null> {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2', {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      powerPreference: 'low-power',
      failIfMajorPerformanceCaveat: true,
    });
    if (!context) return null;
    const engine = new ReliefEngine(canvas, context);
    await engine.renderer.compileAsync(engine.scene, engine.camera);
    return engine;
  }

  resize(width: number, height: number, ratio: number): void {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.renderer.setPixelRatio(Math.min(2, ratio));
    this.renderer.setSize(w, h, false);
    this.uniforms.stage.value.set(w, h);
  }

  /** What to show, and how to get there from what is on screen. */
  show(frame: ReliefFrame, move: ReliefMove): void {
    const first = this.frame === null;
    this.frame = frame;
    const u = this.uniforms;
    u.dark.value = frame.look.dark ? 1 : 0;
    u.ground.value.fromArray(linearRgb(frame.look.ground));
    u.zero.value = frame.box.zero;
    u.lean.value.set(frame.box.lean.x, frame.box.lean.y);
    u.grid.value = frame.grid;
    u.tall.value = frame.box.height - frame.box.zero;
    u.reach.value = Math.max(90, frame.box.width * 0.26);
    u.spread.value = frame.box.width >= 640 ? 20 : 13;

    const seen = new Set<string>();
    for (const layer of frame.layers) {
      seen.add(layer.id);
      const lit = frame.focus === null || frame.focus === layer.month ? 1 : 0;
      let bed = this.beds.get(layer.id);
      if (!bed) {
        bed = {
          low: new Spring(first ? layer.low : 0, 0.1),
          high: new Spring(first ? layer.high : 0, 0.1),
          lit: new Spring(lit, 0.01, { omega: 22, zeta: 1 }),
          layer,
          rgb: [0, 0, 0],
          leaving: false,
        };
        this.beds.set(layer.id, bed);
      }
      bed.layer = layer;
      bed.leaving = false;
      bed.rgb = linearRgb(layer.tint);
      bed.low.target = layer.low;
      bed.high.target = layer.high;
      bed.lit.target = lit;
    }
    for (const [id, bed] of this.beds)
      if (!seen.has(id)) {
        bed.leaving = true;
        bed.low.target = 0;
        bed.high.target = 0;
      }
    this.focus.target = frame.focus ?? frame.count - 1;
    this.open.target = 1;

    if (first) {
      this.focus.snap();
      this.open.snap();
    }
    if (move !== 'settle') this.rest();
    if (move === 'arrive') this.arrive();
    if (move === 'rise') this.rise(frame.focus ?? frame.count - 1, 0);
    this.wake();
  }

  /** The stage came on screen or left it, the tab was hidden or shown. */
  setAwake(awake: boolean): void {
    this.awake = awake;
    if (awake) this.wake();
    else this.stop();
  }

  /** Forget the previous screen's body, so the next one is not tweened from it. */
  clear(): void {
    this.stop();
    this.frame = null;
    this.beds.clear();
    this.blocks.instanceCount = 0;
    this.floor.instanceCount = 0;
  }

  dispose(): void {
    this.stop();
    this.canvas.removeEventListener('webglcontextlost', this.lost);
    this.canvas.removeEventListener('webglcontextrestored', this.restored);
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }

  private reserve(count: number): void {
    if (count <= this.room) return;
    this.room = Math.ceil(count * 1.25);
    this.place = new InstancedBufferAttribute(new Float32Array(this.room * 4), 4);
    this.tint = new InstancedBufferAttribute(new Float32Array(this.room * 3), 3);
    this.look = new InstancedBufferAttribute(new Float32Array(this.room * 4), 4);
    for (const a of [this.place, this.tint, this.look]) a.setUsage(DynamicDrawUsage);
    for (const g of [this.blocks, this.floor]) {
      g.setAttribute('place', this.place);
      g.setAttribute('tint', this.tint);
      g.setAttribute('look', this.look);
    }
  }

  private rest(): void {
    for (const [id, bed] of this.beds) {
      if (bed.leaving) this.beds.delete(id);
      else for (const s of [bed.low, bed.high, bed.lit]) s.snap();
    }
    this.focus.snap();
    this.focus.config = { omega: 20, zeta: 1 };
    this.open.snap();
  }

  /** Years go by under the lamp and it stops at now. */
  private arrive(): void {
    const frame = this.frame!;
    this.focus.value = 0;
    this.focus.velocity = 0;
    this.focus.config = { omega: 9, zeta: 1 };
    this.open.value = 1;
    this.open.config = { omega: 14, zeta: 1 };
    /* Now grows out of what the last close left: that difference is the news. */
    const now = frame.count - 1;
    const heightOf = (month: number) =>
      Math.max(0, ...frame.layers.filter((l) => l.month === month).map((l) => l.high));
    const before = heightOf(now - 1);
    const height = heightOf(now);
    if (before > 0 && height > 0) this.rise(now, before / height);
  }

  /** One month comes up to its place from a part of its height, all its layers together. */
  private rise(month: number, from: number): void {
    for (const bed of this.beds.values()) {
      if (bed.layer.month !== month) continue;
      for (const s of [bed.low, bed.high]) {
        s.value = s.target * from;
        s.config = { ...SEAT, omega: 11 };
      }
    }
  }

  private readonly lost = (event: Event) => {
    /* Without this the browser never offers the context back. */
    event.preventDefault();
    this.stop();
    this.onLost?.();
  };

  private readonly restored = () => this.onRestored?.();

  private wake(): void {
    if (this.raf !== 0 || !this.awake || !this.frame) return;
    this.last = 0;
    this.raf = requestAnimationFrame(this.tick);
  }

  private stop(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private readonly tick = (now: number) => {
    this.raf = 0;
    const seconds = this.last === 0 ? 0 : Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const moving = this.advance(seconds);
    this.draw();
    if (moving) this.raf = requestAnimationFrame(this.tick);
    else this.last = 0;
  };

  /** One step of every spring. True while anything is still on its way. */
  private advance(seconds: number): boolean {
    let moving = false;
    for (const s of [this.focus, this.open]) {
      s.step(seconds);
      if (!s.resting) moving = true;
    }
    if (this.focus.resting) this.focus.config = { omega: 20, zeta: 1 };
    if (this.open.resting) this.open.config = { omega: 14, zeta: 1 };
    for (const [id, bed] of this.beds) {
      if (bed.low.resting && bed.high.resting && bed.lit.resting) {
        if (bed.leaving) this.beds.delete(id);
        continue;
      }
      for (const s of [bed.low, bed.high, bed.lit]) s.step(seconds);
      if (bed.high.resting) {
        bed.high.config = SETTLE;
        bed.low.config = SETTLE;
      }
      moving = true;
    }
    return moving;
  }

  /** Draws what the springs say right now. Synchronous, for the first frame of a screen. */
  draw(): void {
    const frame = this.frame;
    if (!frame) return;
    const slots = spreadMonths(
      frame.count,
      frame.box,
      this.focus.value,
      this.open.value,
      frame.january,
    );
    this.reserve(this.beds.size + frame.count);
    let i = 0;
    for (const bed of this.beds.values()) {
      const slot = slots[bed.layer.month];
      if (!slot || bed.high.value - bed.low.value < 0.25) continue;
      this.place.setXYZW(i, slot.x, slot.half, bed.low.value, bed.high.value);
      this.tint.setXYZ(i, ...bed.rgb);
      this.look.setXYZW(i, bed.lit.value, bed.layer.open ? 1 : 0, bed.layer.top ? 1 : 0, 0);
      i += 1;
    }
    this.floor.instanceCount = i;
    if (frame.echo)
      frame.echo.forEach((high, month) => {
        const slot = slots[month];
        if (!slot || high < 0.25) return;
        this.place.setXYZW(i, slot.x, slot.half, 0, high);
        this.tint.setXYZ(i, 0.5, 0.5, 0.5);
        this.look.setXYZW(i, 1, 0, 0, 1);
        i += 1;
      });
    this.blocks.instanceCount = i;
    /* The lamp stands where the reading is, or over now. */
    const left = Math.floor(this.focus.value);
    const a = slots[Math.max(0, Math.min(slots.length - 1, left))];
    const b = slots[Math.max(0, Math.min(slots.length - 1, left + 1))];
    if (a && b) this.uniforms.lamp.value.set(a.x + (b.x - a.x) * (this.focus.value - left), 1);
    for (const attr of [this.place, this.tint, this.look]) attr.needsUpdate = true;
    this.renderer.render(this.scene, this.camera);
  }
}
