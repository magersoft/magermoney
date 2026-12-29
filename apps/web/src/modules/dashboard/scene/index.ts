/**
 * The glass of the month's plan, lit (docs/design/direction.md, «Сосуд»): one
 * canvas, one fragment shader and a row of springs. No Three.js: there is one
 * body in it and nothing to look around.
 *
 * Fetched by `ui/vessel-loan.ts` alone, dynamically, and never in the entry
 * chunk (test/vessel-boundary.test.ts). It draws a frame only while something
 * in it moves and it may be seen; at rest it owes none.
 */
import { linearRgb, type Oklch } from '@/shared/scene/colour';
import { FRAGMENT, VERTEX } from './shader';
import { Water, type WaterLevels } from './water';

export interface VesselBody {
  /** Shares of the glass, as in the flat drawing. */
  level: number;
  charges: number;
  water: Oklch;
  ahead: Oklch;
  dark: boolean;
  /** px of the figure the glass stands in. */
  glass: { base: number; depth: number; ry: number; pad: number };
}

/** `pour` fills an empty glass, `settle` goes on from what is there, `rest` is there at once. */
export type VesselMove = 'pour' | 'settle' | 'rest';

const srgb = (colour: Oklch) =>
  linearRgb(colour).map((v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)) as [
    number,
    number,
    number,
  ];

function programOf(gl: WebGL2RenderingContext): WebGLProgram | null {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  return gl.getProgramParameter(program, gl.LINK_STATUS) ? program : null;
}

export class VesselScene {
  /** The browser took the context away, or gave it back. */
  onLost: (() => void) | null = null;
  onRestored: (() => void) | null = null;

  private readonly water = new Water();
  private readonly places = new Map<string, WebGLUniformLocation | null>();
  private program: WebGLProgram | null = null;
  private body: VesselBody | null = null;
  private size = { width: 0, height: 0, ratio: 1 };
  private awake = false;
  private raf = 0;
  private last = 0;

  private constructor(
    readonly canvas: HTMLCanvasElement,
    private readonly gl: WebGL2RenderingContext,
  ) {
    canvas.addEventListener('webglcontextlost', (event) => {
      /* Without this it is never given back. */
      event.preventDefault();
      this.stop();
      this.onLost?.();
    });
    canvas.addEventListener('webglcontextrestored', () => {
      if (this.build()) this.onRestored?.();
    });
  }

  /** Null where the device cannot draw it well: a warm phone is worse than a flat picture. */
  static create(): VesselScene | null {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: false,
      /*
       * What is drawn last is what is seen. Without this WebKit on Linux shows
       * the frame before it, and a scene that sleeps owes no other: the old
       * level would stand in the glass after the amounts have been hidden.
       */
      preserveDrawingBuffer: true,
      premultipliedAlpha: true,
      powerPreference: 'low-power',
      failIfMajorPerformanceCaveat: true,
    });
    if (!gl) return null;
    const scene = new VesselScene(canvas, gl);
    return scene.build() ? scene : null;
  }

  get lost(): boolean {
    return this.gl.isContextLost();
  }

  resize(width: number, height: number, ratio: number): void {
    this.size = { width, height, ratio: Math.min(2, ratio) };
    this.canvas.width = Math.round(width * this.size.ratio);
    this.canvas.height = Math.round(height * this.size.ratio);
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
  }

  show(body: VesselBody, move: VesselMove): void {
    const { depth } = body.glass;
    const levels: WaterLevels = {
      level: body.level * depth,
      charges: Math.min(body.charges, body.level) * depth,
      colour: srgb(body.water),
    };
    const first = this.body === null;
    this.body = body;
    this.water[first && move === 'settle' ? 'rest' : move](levels);
    this.wake();
  }

  /** A finger on the glass, `at` 0 to 1 across it. */
  splash(at: number, force: number): void {
    if (!this.body) return;
    this.water.splash(at, force);
    this.wake();
  }

  setAwake(awake: boolean): void {
    this.awake = awake;
    if (awake) this.wake();
    else this.stop();
  }

  /** Forget what was in it and leave nothing on the canvas, which outlives the screen, the lock and the owner. */
  clear(): void {
    this.stop();
    this.body = null;
    this.gl.clearColor(0, 0, 0, 0);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);
  }

  draw(): void {
    const { gl, body, water, size } = this;
    if (!body || !this.program || !size.width || this.lost) return;
    const { base, depth, ry, pad } = body.glass;
    const half = size.width / 2;
    gl.uniform2f(this.at('uSize'), size.width, size.height);
    gl.uniform1f(this.at('uRatio'), size.ratio);
    gl.uniform4f(this.at('uGlass'), half, half - pad, base, depth);
    gl.uniform1f(this.at('uFlat'), ry);
    gl.uniform1f(this.at('uLevel'), water.level.value);
    gl.uniform1f(this.at('uCharges'), Math.min(water.charges.value, water.level.value));
    gl.uniform1f(this.at('uTime'), water.time);
    gl.uniform1f(this.at('uStir'), water.stir);
    gl.uniform1f(this.at('uJet'), water.jet.value);
    gl.uniform1f(this.at('uDark'), body.dark ? 1 : 0);
    gl.uniform1fv(this.at('uWave[0]'), water.wave);
    const [r, g, b] = water.colour.map((s) => s.value) as [number, number, number];
    gl.uniform3f(this.at('uWater'), r, g, b);
    gl.uniform3f(this.at('uAhead'), ...srgb(body.ahead));
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private at(name: string): WebGLUniformLocation | null {
    if (!this.places.has(name))
      this.places.set(name, this.gl.getUniformLocation(this.program!, name));
    return this.places.get(name)!;
  }

  private build(): boolean {
    this.places.clear();
    this.program = programOf(this.gl);
    if (!this.program) return false;
    this.gl.useProgram(this.program);
    this.gl.bindVertexArray(this.gl.createVertexArray());
    return true;
  }

  private wake(): void {
    if (this.raf || !this.awake || !this.body) return;
    this.last = 0;
    this.raf = requestAnimationFrame(this.tick);
  }

  private stop(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private readonly tick = (now: number) => {
    /* A dropped frame slows the picture down rather than tearing it. */
    const moving = this.water.step(this.last ? Math.min(0.05, (now - this.last) / 1000) : 0.016);
    this.last = now;
    this.draw();
    this.raf = moving ? requestAnimationFrame(this.tick) : 0;
  };
}
