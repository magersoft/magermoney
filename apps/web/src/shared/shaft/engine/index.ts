/**
 * The WebGL half of the shaft: everything that needs Three.js, and the only
 * file allowed to import it. It is reached by a dynamic import alone
 * (`../loan.ts`), so none of it is in the entry chunk.
 *
 * Two draw calls: the discs and their shade on the table, both instanced. It
 * draws a frame when something changed and then stops: no loop runs while the
 * body rests, while the tab is hidden or while the stage is off screen.
 */
import {
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  OrthographicCamera,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import type { PlacedDisc } from '../layout';
import { linearRgb } from './colour';
import { DISC_FRAGMENT, DISC_VERTEX, FLOOR_FRAGMENT, FLOOR_VERTEX } from './shaders';
import { SEAT, SETTLE, Spring } from './spring';

/** A year of months, or every currency the catalogue ships with, and the shaft itself. */
const MAX_INSTANCES = 41;
const SEGMENTS = 96;
/** Three quarters of a turn towards the reader, seen a little from above. */
const YAW = (24 * Math.PI) / 180;
const PITCH = (13 * Math.PI) / 180;
/** The view is turned back by this much so the axis lies level on the screen. */
const ROLL = Math.atan2(Math.sin(YAW) * Math.sin(PITCH), Math.cos(YAW));
/** What a level pixel along the axis is worth on screen. */
const ALONG = Math.hypot(Math.cos(YAW), Math.sin(YAW) * Math.sin(PITCH));

export interface ShaftLook {
  dark: boolean;
  /** The colour behind the body. */
  ground: { l: number; c: number; h: number };
  /** The ground is too dark to take a shadow: the body spills its colour on it instead. */
  spill: boolean;
  /** Linear RGB of the shaft and of the light a freshly closed month gives off. */
  steel: { l: number; c: number; h: number };
  glow: { l: number; c: number; h: number };
}

export interface ShaftFrame {
  discs: readonly PlacedDisc[];
  /** The body's full radius, px. */
  radius: number;
  /** Where along the stage the body starts and ends, px. */
  from: number;
  to: number;
  look: ShaftLook;
}

/**
 * `rest` jumps, `settle` moves there, `inspect` lets the discs breathe. `arrive`
 * plays what came after the mark, one piece at a time: gains are put on, losses
 * are turned down. With `press` it is the close itself: the pieces come in hot
 * and the push runs back through the body.
 */
export type ShaftMove =
  { kind: 'rest' } | { kind: 'settle' } | { kind: 'inspect' } | { kind: 'arrive'; press: boolean };

/** Seconds between one piece arriving and the next. */
const ARRIVAL_STEP = 0.26;

interface Body {
  x: Spring;
  half: Spring;
  radius: Spring;
  turn: Spring;
  lit: Spring;
  glow: Spring;
  disc: PlacedDisc;
  /** Seconds left before this disc starts moving. */
  wait: number;
  leaving: boolean;
}

/** The ring of points a disc is swept from, back face to front face. */
function discGeometry(): InstancedBufferGeometry {
  const rings: [side: number, ax: number, rad: number, bore: number, nx: number, nr: number][] = [];
  const d = Math.SQRT1_2;
  for (const side of [-1, 1]) {
    const half: typeof rings = [
      [side, 0, 0, 1, side, 0],
      [side, 0, 1, 0, side, 0],
      [side, 0, 1, 0, side * d, d],
      [side, 1, 0, 0, side * d, d],
      [side, 1, 0, 0, 0, 1],
    ];
    rings.push(...(side === -1 ? half : half.reverse()));
  }
  const position: number[] = [];
  const profile: number[] = [];
  const lean: number[] = [];
  const index: number[] = [];
  const around = SEGMENTS + 1;
  for (const [side, ax, rad, bore, nx, nr] of rings)
    for (let i = 0; i <= SEGMENTS; i += 1) {
      const a = (i / SEGMENTS) * Math.PI * 2 - Math.PI;
      position.push(0, Math.cos(a), Math.sin(a));
      profile.push(side, ax, rad, bore);
      lean.push(nx, nr);
    }
  for (let ring = 0; ring < rings.length - 1; ring += 1)
    for (let i = 0; i < SEGMENTS; i += 1) {
      const a = ring * around + i;
      index.push(a, a + 1, a + around, a + 1, a + around + 1, a + around);
    }
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  geometry.setAttribute('profile', new BufferAttribute(new Float32Array(profile), 4));
  geometry.setAttribute('lean', new BufferAttribute(new Float32Array(lean), 2));
  geometry.setIndex(index);
  return geometry;
}

function floorGeometry(): InstancedBufferGeometry {
  const plane = new BufferGeometry();
  plane.setAttribute(
    'position',
    new BufferAttribute(new Float32Array([-1, 0, -1, -1, 0, 1, 1, 0, 1, 1, 0, -1]), 3),
  );
  plane.setIndex([0, 1, 2, 0, 2, 3]);
  const geometry = new InstancedBufferGeometry();
  geometry.setIndex(plane.index);
  geometry.setAttribute('position', plane.getAttribute('position'));
  return geometry;
}

export class ShaftEngine {
  readonly canvas: HTMLCanvasElement;
  /** The browser took the context away; the stage goes back to the drawing. */
  onLost: (() => void) | null = null;
  /** The browser gave it back, and three.js has rebuilt its side of it. */
  onRestored: (() => void) | null = null;

  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, -4000, 4000);
  private readonly place = new InstancedBufferAttribute(new Float32Array(MAX_INSTANCES * 4), 4);
  private readonly tint = new InstancedBufferAttribute(new Float32Array(MAX_INSTANCES * 3), 3);
  private readonly look = new InstancedBufferAttribute(new Float32Array(MAX_INSTANCES * 4), 4);
  private readonly discs: InstancedBufferGeometry;
  private readonly floor: InstancedBufferGeometry;
  private readonly shared = {
    dark: { value: 0 },
    glowTint: { value: new Vector3() },
  };
  private readonly discUniforms = {
    ...this.shared,
    bevel: { value: 2.4 },
    bore: { value: 6 },
    axisY: { value: 0 },
    light: { value: new Vector2(0, 0) },
    reach: { value: 200 },
    steel: { value: new Vector3() },
    ground: { value: new Vector3() },
  };
  private readonly floorUniforms = {
    ...this.shared,
    floorY: { value: 0 },
    spread: { value: 14 },
    spill: { value: 0 },
  };
  private readonly bodies = new Map<string, Body>();
  private readonly lampX = new Spring(0, 0.4, { omega: 9, zeta: 1 });
  private readonly lampY = new Spring(0, 0.004, { omega: 9, zeta: 1 });
  private frame: ShaftFrame | null = null;
  private width = 1;
  private height = 1;
  private raf = 0;
  private last = 0;
  private awake = true;
  /** The breath of an inspection, 1 fading to 0: how far the discs stand apart. */
  private readonly breath = new Spring(0, 0.002, { omega: 8, zeta: 1 });

  private constructor(canvas: HTMLCanvasElement, context: WebGL2RenderingContext) {
    this.renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true });
    this.renderer.setClearColor(0x000000, 0);
    this.canvas = this.renderer.domElement;
    for (const a of [this.place, this.tint, this.look]) a.setUsage(DynamicDrawUsage);

    this.discs = discGeometry();
    this.floor = floorGeometry();
    for (const g of [this.discs, this.floor]) {
      g.setAttribute('place', this.place);
      g.setAttribute('tint', this.tint);
      g.setAttribute('look', this.look);
      g.instanceCount = 0;
    }
    const floor = new Mesh(
      this.floor,
      new ShaderMaterial({
        uniforms: this.floorUniforms,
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
    const discs = new Mesh(
      this.discs,
      new ShaderMaterial({
        uniforms: this.discUniforms,
        vertexShader: DISC_VERTEX,
        fragmentShader: DISC_FRAGMENT,
        transparent: true,
      }),
    );
    floor.renderOrder = 0;
    discs.renderOrder = 1;
    /* The vertices are placed in the shader, so the bounds three.js would cull by mean nothing. */
    floor.frustumCulled = false;
    discs.frustumCulled = false;
    const turned = new Group();
    turned.add(floor, discs);
    turned.rotation.set(PITCH, -YAW, 0, 'XYZ');
    const level = new Group();
    level.add(turned);
    level.rotation.z = ROLL;
    this.scene.add(level);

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
  static async create(): Promise<ShaftEngine | null> {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2', {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      powerPreference: 'low-power',
      failIfMajorPerformanceCaveat: true,
    });
    if (!context) return null;
    const engine = new ShaftEngine(canvas, context);
    await engine.renderer.compileAsync(engine.scene, engine.camera);
    return engine;
  }

  resize(width: number, height: number, ratio: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.renderer.setPixelRatio(Math.min(2, ratio));
    this.renderer.setSize(this.width, this.height, false);
    this.camera.left = 0;
    this.camera.right = this.width;
    this.camera.top = this.height / 2;
    this.camera.bottom = -this.height / 2;
    this.camera.updateProjectionMatrix();
  }

  /** What to show, and how to get there from what is on screen. */
  show(frame: ShaftFrame, move: ShaftMove): void {
    const first = this.frame === null;
    this.frame = frame;
    this.shared.dark.value = frame.look.dark ? 1 : 0;
    this.shared.glowTint.value.fromArray(linearRgb(frame.look.glow));
    this.discUniforms.steel.value.fromArray(linearRgb(frame.look.steel));
    this.discUniforms.ground.value.fromArray(linearRgb(frame.look.ground));
    this.floorUniforms.spill.value = frame.look.spill ? 1 : 0;
    this.discUniforms.bevel.value = Math.max(1.4, frame.radius * 0.045);
    this.discUniforms.bore.value = frame.radius * 0.1;
    this.discUniforms.axisY.value = frame.radius * 0.1;
    this.discUniforms.reach.value = this.width * 0.34;
    this.floorUniforms.floorY.value = -frame.radius * 0.9;
    this.floorUniforms.spread.value = frame.radius * 0.2;

    const length = (frame.to - frame.from) / ALONG;
    const start = frame.from / ALONG;
    const seen = new Set<string>();
    for (const disc of frame.discs.slice(0, MAX_INSTANCES - 1)) {
      seen.add(disc.id);
      const x = start + ((disc.from + disc.to) / 2) * length;
      const half = ((disc.to - disc.from) / 2) * length;
      const radius = disc.radius * frame.radius;
      let body = this.bodies.get(disc.id);
      const fresh = body === undefined;
      if (!body) {
        body = {
          x: new Spring(x, 0.05),
          half: new Spring(half, 0.05),
          radius: new Spring(radius, 0.05),
          turn: new Spring(0, 0.002),
          lit: new Spring(disc.lit ? 1 : 0, 0.004),
          glow: new Spring(0, 0.004, { omega: 2.6, zeta: 1 }),
          disc,
          wait: 0,
          leaving: false,
        };
        this.bodies.set(disc.id, body);
      }
      body.disc = disc;
      body.leaving = false;
      body.x.target = x;
      body.half.target = half;
      body.radius.target = radius;
      body.lit.target = disc.lit ? 1 : 0;
      /* A disc that was not there grows from the shaft, it does not blink into place. */
      if (fresh && !first && move.kind !== 'rest') {
        body.radius.value = this.discUniforms.bore.value;
        body.half.value = half * 0.6;
      }
    }
    for (const [id, body] of this.bodies)
      if (!seen.has(id)) {
        body.leaving = true;
        body.radius.target = 0;
        body.half.target = 0;
      }

    if (first) {
      this.lampX.snap(this.restingLamp());
      this.lampY.snap(0);
    }
    if (move.kind === 'rest') this.rest();
    if (move.kind === 'inspect') this.inspect();
    if (move.kind === 'arrive') this.arrive(move.press);
    this.wake();
  }

  /** The lamp follows a pointer over the stage, `null` when it leaves. */
  point(at: { x: number; y: number } | null): void {
    this.lampX.target = at ? at.x / ALONG : this.restingLamp();
    this.lampY.target = at ? 1 - (2 * at.y) / this.height : 0;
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
    this.bodies.clear();
    this.breath.snap(0);
    this.discs.instanceCount = 0;
    this.floor.instanceCount = 0;
  }

  dispose(): void {
    this.stop();
    this.canvas.removeEventListener('webglcontextlost', this.lost);
    this.canvas.removeEventListener('webglcontextrestored', this.restored);
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }

  private restingLamp(): number {
    return (this.width * 0.3) / ALONG;
  }

  private rest(): void {
    for (const [id, b] of this.bodies) {
      if (b.leaving) {
        this.bodies.delete(id);
        continue;
      }
      for (const s of [b.x, b.half, b.radius, b.turn, b.lit]) s.snap();
      b.glow.snap(0);
      b.wait = 0;
    }
    this.breath.snap(0);
    this.lampX.snap(this.restingLamp());
    this.lampY.snap(0);
  }

  /** The body is loosened, looked along with the lamp, and closes up again. */
  private inspect(): void {
    this.breath.value = 0;
    this.breath.velocity = 16;
    this.breath.target = 0;
    this.lampX.value = this.width * 1.15;
    this.lampX.velocity = 0;
    this.lampX.target = this.restingLamp();
    let i = 0;
    for (const b of this.bodies.values()) {
      b.turn.velocity += 5 + i * 0.6;
      b.turn.target = b.turn.value + 0.9;
      i += 1;
    }
  }

  /**
   * What came after the mark, in the order it stands on the shaft. A gain comes
   * along the bare shaft from the open end and seats; a loss starts at the full
   * width and is turned down to its neck.
   */
  private arrive(press: boolean): void {
    const pieces = [...this.bodies.values()]
      .filter((b) => b.disc.arrives && !b.leaving)
      .sort((a, b) => a.x.target - b.x.target);
    const full = this.frame!.radius;
    pieces.forEach((b, i) => {
      b.x.snap();
      b.half.snap();
      b.wait = 0.12 + i * ARRIVAL_STEP;
      if (b.disc.arrives === 'cut') b.radius.value = full;
      else {
        b.radius.snap();
        b.x.value = this.width / ALONG + b.half.target * 2 + full;
        b.x.config = SEAT;
      }
      b.turn.value = -4.5;
      b.turn.target = 0;
      b.turn.config = { omega: 8, zeta: 1 };
      if (press) {
        b.glow.value = 1;
        b.glow.target = 0;
      }
    });
    if (press && pieces.length > 0) {
      const first = pieces[0]!;
      const before = [...this.bodies.values()]
        .filter((b) => !b.disc.arrives && !b.leaving && b.x.target < first.x.target)
        .sort((a, b) => b.x.target - a.x.target);
      before.forEach((b, i) => {
        b.wait = 0.4 + i * 0.03;
        b.x.config = SEAT;
        /* The push fades as it goes: the first neighbour takes most of it. */
        b.x.velocity = -110 * 0.78 ** i;
        b.glow.value = 0.35 * 0.7 ** i;
      });
    }
    this.lampX.value = this.width / ALONG;
    this.lampX.target = this.restingLamp();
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
    for (const s of [this.lampX, this.lampY, this.breath]) {
      s.step(seconds);
      if (!s.resting) moving = true;
    }
    for (const [id, b] of this.bodies) {
      if (b.wait > 0) {
        b.wait -= seconds;
        moving = true;
        if (b.wait > 0) continue;
      }
      for (const s of [b.x, b.half, b.radius, b.turn, b.lit, b.glow]) {
        s.step(seconds);
        if (!s.resting) moving = true;
      }
      if (b.x.resting) b.x.config = SETTLE;
      if (b.leaving && b.radius.value <= this.discUniforms.bore.value) this.bodies.delete(id);
    }
    return moving;
  }

  /** Draws what the springs say right now. Synchronous, for the first frame of a screen. */
  draw(): void {
    const frame = this.frame;
    if (!frame) return;
    this.discUniforms.light.value.set(this.lampX.value, this.lampY.value);
    const mid = (frame.from + frame.to) / 2 / ALONG;
    const spread = 1 + this.breath.value * 0.055;

    let i = 0;
    for (const b of this.bodies.values()) {
      const [r, g, blue] = linearRgb(b.disc.tint);
      this.place.setXYZW(
        i,
        mid + (b.x.value - mid) * spread,
        Math.max(0.2, b.half.value * (1 - this.breath.value * 0.05)),
        Math.max(0.2, b.radius.value),
        b.turn.value,
      );
      this.tint.setXYZ(i, r, g, blue);
      this.look.setXYZW(i, b.lit.value, b.glow.value, b.disc.knurled ? 1 : 0, 0);
      i += 1;
    }
    const lit = i;
    /* The shaft runs a little past the body at both ends: it is there before the money is. */
    const overhang = frame.radius * 0.16;
    this.place.setXYZW(
      i,
      mid,
      (frame.to - frame.from) / ALONG / 2 + overhang,
      this.discUniforms.bore.value,
      0,
    );
    this.tint.setXYZ(i, 1, 1, 1);
    this.look.setXYZW(i, 1, 0, 0, 1);
    this.discs.instanceCount = i + 1;
    /* The shaft is thin enough to throw no shade worth drawing. */
    this.floor.instanceCount = lit;
    for (const a of [this.place, this.tint, this.look]) a.needsUpdate = true;
    this.renderer.render(this.scene, this.camera);
  }
}
