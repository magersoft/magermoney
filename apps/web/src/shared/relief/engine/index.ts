/**
 * The WebGL half of the relief: everything that needs Three.js, and the only
 * file allowed to import it. It is reached by a dynamic import alone
 * (`../loan.ts`), so none of it is in the entry chunk.
 *
 * Three draw calls: the air behind the body, its shade on the table and the
 * layers themselves, all instanced. It draws a frame when something changed and
 * then stops: no loop runs while the body rests, while the tab is hidden or
 * while the stage is off screen.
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
import {
  monthWeights,
  placeMonths,
  wallEnds,
  type PlacedLayer,
  type ReliefBox,
  type ReliefSlot,
  type ReliefTint,
} from '../layout';
import { linearRgb } from '@/shared/scene/colour';
import { castShade, lampAt } from './light';
import { shadeDepth } from './shade';
import {
  AIR_FRAGMENT,
  AIR_VERTEX,
  FLOOR_FRAGMENT,
  FLOOR_VERTEX,
  LAYER_FRAGMENT,
  LAYER_VERTEX,
} from './shaders';
import { SEAT, SETTLE, Spring, type SpringConfig } from '@/shared/scene/spring';

export interface ReliefFrame {
  /** How many months stand across the stage. */
  count: number;
  layers: readonly (PlacedLayer & { tint: ReliefTint })[];
  /** The first month of a year: light is left before it. */
  january: (month: number) => boolean;
  /** Px each month stands in all, while one currency is taken out; null otherwise. */
  echo: readonly number[] | null;
  box: ReliefBox;
  /** The month being read, or null: then the whole body is lit. */
  focus: number | null;
  /** Px from zero to the end of the scale: what the lamp is hung by. */
  tall: number;
  look: { dark: boolean; ground: ReliefTint };
  /** Every colour a layer can have here: in the shade none may pass for another. */
  palette: readonly ReliefTint[];
}

/**
 * `rest` jumps, `settle` moves there. `enter` stands still too, and only the
 * light comes up: the scene takes over from the flat drawing without a flash.
 * `arrive` is the first look: a light and an opening run through the years and
 * stop at now, and the latest month grows from where the last close left it. `rise` is the close: the month being read
 * comes up from the ground into its place, and nothing else moves.
 */
export type ReliefMove = 'rest' | 'settle' | 'enter' | 'arrive' | 'rise';

/** The lamp goes with a finger, and takes its time back to its place. */
const FOLLOW: SpringConfig = { omega: 15, zeta: 0.9 };
const RETURN: SpringConfig = { omega: 6, zeta: 1 };
/** How slowly a month cools after the lamp. It warms at once. */
const COOL: SpringConfig = { omega: 5, zeta: 1 };
/** A new number in one month or two is news; in all of them it is another currency or another scale. */
const NEWS = 2;

/** How fast the month being read comes under the finger, 1/s: within two frames, where its room takes ten. */
const UNDER = 60;

/** Nothing to compare with after the last year, and nowhere for its walls to stop, px. */
const NONE = -1e4;
const FAR = 1e4;

/** The edge of the shade in air that is lit down to the ground, px. */
const LIT = -40;

/** The further from the finger, the later a month answers and the less it swings. The one under it is on time. */
const answer = (away: number): SpringConfig => ({
  omega: (away === 0 ? 48 : 24) / (1 + 0.22 * Math.min(8, away)),
  zeta: Math.min(1, 0.58 + 0.08 * away),
});

interface Bed {
  low: Spring;
  high: Spring;
  lit: Spring;
  layer: ReliefFrame['layers'][number];
  /** Its colour, and what the deepest shade leaves of it. */
  rgb: [number, number, number, number];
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

function quadGeometry(): InstancedBufferGeometry {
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
  private blocks!: InstancedBufferGeometry;
  private floor!: InstancedBufferGeometry;
  private air!: InstancedBufferGeometry;
  private meshes: Mesh[] = [];
  private room = 0;
  private place!: InstancedBufferAttribute;
  private tint!: InstancedBufferAttribute;
  private look!: InstancedBufferAttribute;
  private light!: InstancedBufferAttribute;
  private year!: InstancedBufferAttribute;
  private span!: InstancedBufferAttribute;
  private readonly uniforms = {
    stage: { value: new Vector2(1, 1) },
    zero: { value: 0 },
    lean: { value: new Vector2() },
    lamp: { value: new Vector2() },
    near: { value: 0 },
    sun: { value: 1 },
    reach: { value: 100 },
    dark: { value: 0 },
    ground: { value: new Vector3() },
    tall: { value: 1 },
    spread: { value: 14 },
  };
  private readonly beds = new Map<string, Bed>();
  /** Room each month asks for and how warm it is from the lamp, by month. */
  private weights: Spring[] = [];
  private warmth: Spring[] = [];
  /** Where the middle of the month being read stands, as a part of the room all of them take. */
  private under = 0;
  private readonly lampX = new Spring(0, 1, RETURN);
  private readonly lampY = new Spring(0, 0.5, RETURN);
  private readonly near = new Spring(0, 0.01, RETURN);
  private readonly sun = new Spring(1, 0.004, { omega: 9, zeta: 1 });
  /** Runs through the years once, on the first look; resting otherwise. */
  private readonly run = new Spring(0, 0.01, { omega: 9, zeta: 1 });
  /** The colours of this palette, worked out once: a finger asks for all of them on every month. */
  private readonly colours = new Map<string, Bed['rgb']>();
  private palette: ReliefFrame['palette'] = [];
  private shade = new Float32Array(0);
  private heights = new Float32Array(0);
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
    const air = new Mesh(
      this.air,
      new ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: AIR_VERTEX,
        fragmentShader: AIR_FRAGMENT,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: CustomBlending,
        blendSrc: OneFactor,
        blendDst: OneMinusSrcAlphaFactor,
      }),
    );
    air.renderOrder = 0;
    floor.renderOrder = 1;
    blocks.renderOrder = 2;
    /* The vertices are placed in the shader, so the bounds three.js would cull by mean nothing. */
    floor.frustumCulled = false;
    blocks.frustumCulled = false;
    air.frustumCulled = false;
    this.scene.add(air, floor, blocks);
    this.meshes = [air, floor, blocks];
    this.canvas.addEventListener('webglcontextlost', this.onLoss);
    this.canvas.addEventListener('webglcontextrestored', this.onReturn);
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
    /* A driver that refuses the shaders would leave an empty stage where the drawing was. */
    let refused = false;
    engine.renderer.debug.onShaderError = () => (refused = true);
    await engine.renderer.compileAsync(engine.scene, engine.camera);
    engine.renderer.render(engine.scene, engine.camera);
    if (!refused) return engine;
    engine.dispose();
    return null;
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
    const unit = this.frame?.box.perUnit ?? 0;
    this.frame = frame;
    const u = this.uniforms;
    u.dark.value = frame.look.dark ? 1 : 0;
    u.ground.value.fromArray(linearRgb(frame.look.ground));
    u.zero.value = frame.box.zero;
    u.lean.value.set(frame.box.lean.x, frame.box.lean.y);
    u.tall.value = Math.max(1, frame.tall);
    u.reach.value = Math.max(90, frame.box.width * 0.26);
    u.spread.value = frame.box.width >= 640 ? 20 : 13;

    const news = first || move !== 'settle' ? [] : this.changed(frame, unit);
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
          rgb: [0, 0, 0, 1],
          leaving: false,
        };
        this.beds.set(layer.id, bed);
      }
      bed.layer = layer;
      bed.leaving = false;
      bed.rgb = this.colour(layer.tint, frame.palette);
      bed.low.target = layer.low;
      bed.high.target = layer.high;
      bed.lit.target = lit;
      /* What a finger is on is lit before it has gone on; what it left fades after it. */
      if (frame.focus === layer.month) bed.lit.snap();
    }
    for (const [id, bed] of this.beds)
      if (!seen.has(id)) {
        bed.leaving = true;
        bed.low.target = 0;
        bed.high.target = 0;
      }
    this.aim(frame);
    if (move !== 'settle') this.rest();
    if (move === 'enter' || move === 'arrive' || (first && move === 'rise')) this.sun.value = 0;
    if (move === 'arrive') this.arrive();
    if (move === 'rise') this.rise(frame.focus ?? frame.count - 1, 0);
    if (news.length > 0 && news.length <= NEWS) for (const month of news) this.ring(month);
    this.wake();
  }

  /** The stage came on screen or left it, the tab was hidden or shown. */
  setAwake(awake: boolean): void {
    this.awake = awake;
    if (awake) this.wake();
    else this.stop();
  }

  /** The browser has taken the context and has not given it back yet. */
  get lost(): boolean {
    return this.renderer.getContext().isContextLost();
  }

  /**
   * Forget the previous screen's body, so the next one is not tweened from it,
   * and take it off the canvas, which outlives the screen, the lock and the owner.
   */
  clear(): void {
    this.stop();
    this.renderer.clear();
    this.frame = null;
    this.beds.clear();
    this.weights = [];
    this.warmth = [];
    for (const g of [this.blocks, this.floor, this.air]) g.instanceCount = 0;
  }

  dispose(): void {
    this.stop();
    this.canvas.removeEventListener('webglcontextlost', this.onLoss);
    this.canvas.removeEventListener('webglcontextrestored', this.onReturn);
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }

  private reserve(count: number): void {
    if (count <= this.room) return;
    this.room = Math.ceil(count * 1.25);
    /*
     * New geometries with the new buffers: three.js settles how many instances
     * one can draw when it first draws it, and quietly leaves out the rest.
     */
    for (const g of [this.air, this.floor, this.blocks]) g?.dispose();
    this.air = quadGeometry();
    this.floor = quadGeometry();
    this.blocks = blockGeometry();
    [this.air, this.floor, this.blocks].forEach((g, i) => {
      g.instanceCount = 0;
      const mesh = this.meshes[i];
      if (mesh) mesh.geometry = g;
    });
    this.place = new InstancedBufferAttribute(new Float32Array(this.room * 4), 4);
    this.tint = new InstancedBufferAttribute(new Float32Array(this.room * 4), 4);
    this.look = new InstancedBufferAttribute(new Float32Array(this.room * 4), 4);
    this.light = new InstancedBufferAttribute(new Float32Array(this.room * 4), 4);
    this.year = new InstancedBufferAttribute(new Float32Array(this.room * 4), 4);
    this.span = new InstancedBufferAttribute(new Float32Array(this.room * 4), 4);
    for (const g of [this.blocks, this.floor]) {
      g.setAttribute('place', this.place);
      g.setAttribute('tint', this.tint);
      g.setAttribute('look', this.look);
    }
    this.blocks.setAttribute('light', this.light);
    this.blocks.setAttribute('year', this.year);
    this.air.setAttribute('span', this.span);
    for (const a of this.buffers()) a.setUsage(DynamicDrawUsage);
  }

  private buffers(): InstancedBufferAttribute[] {
    return [this.place, this.tint, this.look, this.light, this.year, this.span];
  }

  /**
   * The months whose amount is another one. Told in money, `unit` px before for
   * each of it: a new number can move the end of the scale, and then every
   * month stands at another height.
   */
  private changed(frame: ReliefFrame, unit: number): number[] {
    const before = new Float32Array(frame.count);
    const after = new Float32Array(frame.count);
    for (const bed of this.beds.values())
      if (!bed.leaving && bed.layer.month < frame.count)
        before[bed.layer.month]! += bed.high.target - bed.low.target;
    for (const l of frame.layers) after[l.month]! += l.high - l.low;
    const by = unit > 0 ? frame.box.perUnit / unit : 1;
    const months: number[] = [];
    after.forEach((h, month) => {
      if (Math.abs(h - before[month]! * by) > 0.5) months.push(month);
    });
    return months;
  }

  private colour(tint: ReliefTint, palette: readonly ReliefTint[]): Bed['rgb'] {
    if (palette !== this.palette) {
      this.palette = palette;
      this.colours.clear();
    }
    const key = `${tint.l} ${tint.c} ${tint.h}`;
    let rgb = this.colours.get(key);
    if (!rgb) {
      const own = linearRgb(tint);
      this.colours.set(key, (rgb = [...own, shadeDepth(own, palette.map(linearRgb))]));
    }
    return rgb;
  }

  /** Where the lamp, the widths and the warmth are going. */
  private aim(frame: ReliefFrame): void {
    const { count, box, focus } = frame;
    const at = focus ?? count - 1;
    const targets = monthWeights(count, box, at, 1);
    if (this.weights.length !== count) {
      this.weights = targets.map((w) => new Spring(w, 0.02));
      this.warmth = targets.map(() => new Spring(0, 0.02, COOL));
    }
    targets.forEach((w, month) => {
      const spring = this.weights[month]!;
      spring.target = w;
      spring.config = answer(Math.abs(month - at));
      const warm = this.warmth[month]!;
      warm.target = month === focus ? 1 : 0;
      warm.config = COOL;
      if (month === focus) warm.snap();
    });
    if (focus !== null) this.under = this.middle(focus, 'value');
    const x = focus === null ? null : placeMonths(targets, box, frame.january)[focus]!.x;
    const lamp = lampAt(x, frame.tall, box);
    this.lampX.target = lamp.x;
    this.lampY.target = lamp.y;
    this.near.target = focus === null ? 0 : 1;
    this.sun.target = 1;
    for (const s of [this.lampX, this.lampY, this.near])
      s.config = focus === null ? RETURN : FOLLOW;
  }

  private rest(): void {
    for (const [id, bed] of this.beds) {
      if (bed.leaving) this.beds.delete(id);
      else for (const s of [bed.low, bed.high, bed.lit]) s.snap();
    }
    for (const s of this.springs()) s.snap();
    this.run.snap(0);
    const focus = this.frame?.focus ?? null;
    if (focus !== null) this.under = this.middle(focus, 'target');
  }

  private *springs(): Iterable<Spring> {
    yield this.lampX;
    yield this.lampY;
    yield this.near;
    yield this.sun;
    yield this.run;
    yield* this.weights;
    yield* this.warmth;
  }

  private middle(month: number, of: 'value' | 'target'): number {
    let before = 0;
    let all = 0;
    this.weights.forEach((w, i) => {
      if (i < month) before += w[of];
      all += w[of];
    });
    return (before + this.weights[month]![of] / 2) / all;
  }

  /**
   * Keeps the month being read under the finger. The months open and close with
   * a lag, and all that lag adds up along the row: at the speed of a hand the
   * lit month would stand some 40 px from the finger. So the two sides of it
   * are made to share the rest of the room as they will once nothing moves.
   */
  private follow(seconds: number): boolean {
    const month = this.frame?.focus ?? null;
    if (month === null) return false;
    const goal = this.middle(month, 'target');
    const all = this.weights.reduce((sum, w) => sum + w.value, 0);
    this.under += (goal - this.under) * (1 - Math.exp(-UNDER * seconds));
    if (Math.abs(goal - this.under) * all < 0.1) this.under = goal;
    const at = this.middle(month, 'value');
    if (Math.abs(this.under - at) * all > 0.01) {
      const own = this.weights[month]!.value;
      const before = at * all - own / 2;
      const after = all - own - before;
      const room = Math.min(all - own, Math.max(0, this.under * all - own / 2));
      this.weights.forEach((w, i) => {
        if (i < month && before > 0) w.value *= room / before;
        if (i > month && after > 0) w.value *= (all - own - room) / after;
      });
    }
    return this.under !== goal;
  }

  /** The lamp comes up over the years, an opening runs through them and stops at now. */
  private arrive(): void {
    const frame = this.frame!;
    this.lampY.value = 0;
    this.lampY.config = { omega: 4, zeta: 1 };
    this.run.value = -(frame.count - 1);
    /* Now grows out of what the last close left: that difference is the news. */
    const now = frame.count - 1;
    const heightOf = (month: number) =>
      Math.max(0, ...frame.layers.filter((l) => l.month === month).map((l) => l.high));
    const before = heightOf(now - 1);
    const height = heightOf(now);
    if (before > 0 && height > 0) this.rise(now, before / height);
  }

  /** A month has a new number: it lights up and its neighbours give way for a moment. */
  private ring(month: number): void {
    for (const bed of this.beds.values())
      if (bed.layer.month === month) for (const s of [bed.low, bed.high]) s.config = SEAT;
    this.warmth.forEach((s, i) => {
      const away = Math.abs(i - month);
      if (away > 6) return;
      s.value = Math.max(s.value, Math.exp(-away * 0.7));
      s.config = COOL;
      const w = this.weights[i]!;
      w.velocity += (away === 0 ? 9 : 5 * Math.exp(-away / 2)) * w.target;
      w.config = answer(away);
    });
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

  private readonly onLoss = (event: Event) => {
    /* Without this the browser never offers the context back. */
    event.preventDefault();
    this.stop();
    this.onLost?.();
  };

  private readonly onReturn = () => this.onRestored?.();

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
    for (const s of this.springs()) {
      if (s.resting) continue;
      s.step(seconds);
      moving = true;
    }
    if (this.follow(seconds)) moving = true;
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
    const { count, box, january } = frame;
    /* On the first look the opening runs up to now; after it every month answers for itself. */
    const weights = this.run.resting
      ? this.weights.map((s) => s.value)
      : monthWeights(count, box, count - 1 + this.run.value, 1);
    const slots = placeMonths(weights, box, january);
    if (this.heights.length !== count) {
      this.heights = new Float32Array(count);
      this.shade = new Float32Array(count * 2);
    }
    this.heights.fill(0);
    for (const bed of this.beds.values())
      if (bed.layer.month < count)
        this.heights[bed.layer.month] = Math.max(this.heights[bed.layer.month]!, bed.high.value);
    castShade(slots, this.heights, { x: this.lampX.value, y: this.lampY.value }, this.shade);
    const stands = new Set([...this.beds.values()].map((bed) => bed.layer.month));
    const years = this.years(slots, january);
    const walls = wallEnds(slots, (month) => stands.has(month), box.lean);
    this.reserve(this.beds.size + count + 2);
    let i = 0;
    for (const bed of this.beds.values()) {
      const slot = slots[bed.layer.month];
      if (!slot || bed.high.value - bed.low.value < 0.25) continue;
      this.place.setXYZW(i, slot.x, slot.half, bed.low.value, bed.high.value);
      this.tint.setXYZW(i, ...bed.rgb);
      this.look.setXYZW(i, bed.lit.value, bed.layer.open ? 1 : 0, bed.layer.top ? 1 : 0, 0);
      const m = bed.layer.month;
      const { from, to, after } = years[m]!;
      this.light.setXYZW(
        i,
        this.shade[m * 2]!,
        this.shade[m * 2 + 1]!,
        this.warmth[m]!.value,
        after,
      );
      this.year.setXYZW(i, from, to, this.heights[m]!, Math.min(FAR, walls[m]!));
      i += 1;
    }
    this.floor.instanceCount = i;
    if (frame.echo)
      frame.echo.forEach((high, month) => {
        const slot = slots[month];
        if (!slot || high < 0.25) return;
        this.place.setXYZW(i, slot.x, slot.half, 0, high);
        this.tint.setXYZW(i, 0.5, 0.5, 0.5, 1);
        this.look.setXYZW(i, 1, 0, 0, 1);
        this.light.setXYZW(i, 0, 0, 0, NONE);
        this.year.setXYZW(i, 0, FAR, high, FAR);
        i += 1;
      });
    this.blocks.instanceCount = i;
    this.air.instanceCount = this.fillAir(slots, stands);
    const u = this.uniforms;
    u.lamp.value.set(this.lampX.value, this.lampY.value);
    u.near.value = this.near.value;
    u.sun.value = this.sun.value;
    for (const a of this.buffers()) a.needsUpdate = true;
    this.renderer.render(this.scene, this.camera);
  }
  /** Px where the year of every month begins and ends, and how high the money stands after it. */
  private years(slots: readonly ReliefSlot[], january: (month: number) => boolean) {
    const out: { from: number; to: number; after: number }[] = [];
    let from = 0;
    slots.forEach((_, i) => {
      if (i + 1 < slots.length && !january(i + 1)) return;
      const year = {
        from: slots[from]!.x - slots[from]!.half,
        to: slots[i]!.x + slots[i]!.half,
        after: this.heights[i + 1] ?? NONE,
      };
      while (from <= i) {
        out[from] = year;
        from += 1;
      }
    });
    return out;
  }

  /**
   * The air from one side of the stage to the other, in the stretches the
   * months make. Beyond them it is lit: a shade with nothing to fall on would
   * only end in a corner of the stage. Where nothing stands it is not lit up
   * to the months beside it, so an empty place is the page and nothing else.
   */
  private fillAir(slots: readonly ReliefSlot[], stands: ReadonlySet<number>): number {
    const first = slots[0];
    const last = slots.at(-1);
    if (!first || !last) return 0;
    let i = 0;
    const put = (from: number, to: number, left: number, right: number) =>
      this.span.setXYZW(i++, from, to, Math.max(LIT, left), Math.max(LIT, right));
    put(0, first.x - first.half, LIT, LIT);
    let before = 0;
    slots.forEach(({ x, half }, m) => {
      const next = slots[m + 1];
      const to = next ? next.x - next.half : x + half;
      if (!stands.has(m)) {
        let n = m + 1;
        while (n < slots.length && !stands.has(n)) n += 1;
        const beside = Math.max(before, this.heights[n] ?? 0, this.shade[m * 2]!);
        return put(x - half, to, beside, beside);
      }
      before = this.heights[m]!;
      const right = this.shade[m * 2 + 1]!;
      put(x - half, to, this.shade[m * 2]!, next ? Math.max(right, this.shade[m * 2 + 2]!) : right);
    });
    /* A shade that goes over the last month goes on past it; its own is not drawn. */
    const past = this.shade[slots.length * 2 - 1]!;
    const over = Math.min(1, Math.max(0, (past - this.heights[slots.length - 1]!) / 12));
    const tail = LIT + (past - LIT) * over;
    put(last.x + last.half, this.frame!.box.width, tail, tail);
    return i;
  }
}
