import { Spring, type SpringConfig } from '@/shared/scene/spring';

/** Points across the surface; the shader reads as many (`uWave` in shader.ts). */
export const POINTS = 33;
const HIGHEST = 7;
/**
 * The surface moves in equal steps, however long the frames are. Steps of
 * uneven length feed the waves: a device that holds a frame back every tenth of
 * a second would keep them up for good, and the scene would never sleep.
 */
const STEP = 1 / 240;

/** Money is poured and not thrown: nothing here passes its place. */
const slow = (omega: number): SpringConfig => ({ omega, zeta: 1 });

export interface WaterLevels {
  /** px over the bottom of the glass. */
  level: number;
  charges: number;
  /** sRGB, 0 to 1. */
  colour: readonly [number, number, number];
}

/**
 * What is in the glass between two frames: the levels on their way, and the
 * surface as a row of points joined by springs. `step` says whether anything
 * still moves; when it says no, the surface is flat and no frame is owed.
 */
export class Water {
  readonly level = new Spring(0, 0.02, slow(4.6));
  readonly charges = new Spring(0, 0.02, slow(5.2));
  readonly colour = [0, 1, 2].map(() => new Spring(0, 0.002, slow(6)));
  /** The jet: 1 while it is poured. */
  readonly jet = new Spring(0, 0.005, slow(9));
  readonly wave = new Float32Array(POINTS);
  /** How high the surface stands off its rest, px. */
  stir = 0;
  time = 0;
  private readonly speed = new Float32Array(POINTS);
  /** What the last frame left short of a whole step, s. */
  private owed = 0;

  private aim(to: WaterLevels): void {
    this.level.target = to.level;
    this.charges.target = to.charges;
    to.colour.forEach((v, i) => (this.colour[i]!.target = v));
  }
  settle(to: WaterLevels): void {
    this.aim(to);
  }
  rest(to: WaterLevels): void {
    this.aim(to);
    for (const s of [this.level, this.charges, ...this.colour]) s.snap();
    this.jet.snap(0);
    this.calm();
    /* The light in the water too: hidden, one picture is the same as another to the pixel. */
    this.time = 0;
  }
  pour(to: WaterLevels): void {
    this.rest(to);
    this.level.snap(0);
    this.charges.snap(0);
    this.aim(to);
    this.jet.snap(1);
  }
  /** A finger on the glass, `at` 0 to 1 across it. */
  splash(at: number, force: number): void {
    if (this.level.value < 8) return;
    const i = Math.round(at * (POINTS - 1));
    for (let j = -3; j <= 3; j += 1)
      if (i + j >= 0 && i + j < POINTS) this.speed[i + j]! -= force * Math.exp((-j * j) / 3);
  }

  step(seconds: number): boolean {
    const springs = [this.level, this.charges, this.jet, ...this.colour];
    for (const s of springs) s.step(seconds);
    const { level, jet } = this;
    if (jet.target && Math.abs(level.target - level.value) < Math.max(4, level.target * 0.05))
      jet.target = 0;
    this.ripple(seconds);
    const moving = springs.some((s) => !s.resting);
    /* Woken with nothing to do, it is the same picture again, the light in it too. */
    if (moving || this.stir > 0) this.time += seconds * Math.min(1.4, 0.25 + this.stir * 0.5);
    if (!moving && this.stir < 0.12) this.calm();
    return moving || this.stir > 0;
  }

  private ripple(seconds: number): void {
    const { wave, speed, level, jet } = this;
    for (this.owed += seconds; this.owed >= STEP; this.owed -= STEP) {
      for (let i = 0; i < POINTS; i += 1) {
        const here = wave[i]!;
        const pull = wave[Math.max(0, i - 1)]! + wave[Math.min(POINTS - 1, i + 1)]! - 2 * here;
        speed[i]! += (pull * 300 - here * 30 - speed[i]! * 1.9) * STEP;
      }
      for (let i = 0; i < POINTS; i += 1) wave[i]! += speed[i]! * STEP;
    }
    if (jet.value > 0.05) {
      const middle = POINTS >> 1;
      for (let j = -2; j <= 2; j += 1)
        speed[middle + j]! -= (26 + Math.sin(this.time * 23 + j) * 30) * seconds * 8 * jet.value;
    } else if (Math.abs(level.velocity) > 8)
      for (let i = 0; i < POINTS; i += 1)
        speed[i]! += Math.sin(i * 0.7 + this.time * 6) * level.velocity * seconds * 0.5;
    this.stir = 0;
    for (let i = 0; i < POINTS; i += 1) {
      wave[i] = Math.max(-HIGHEST, Math.min(HIGHEST, wave[i]!));
      this.stir = Math.max(this.stir, Math.abs(wave[i]!), Math.abs(speed[i]!) * 0.12);
    }
  }

  private calm(): void {
    this.wave.fill(0);
    this.speed.fill(0);
    this.owed = 0;
    this.stir = 0;
  }
}
