/**
 * The spring what a scene shows settles on. A critically damped one never overshoots;
 * `SEAT` lets a heavy block pass its place by a hair once, the way stone is
 * set, and is used where a month arrives: the first look and the close.
 *
 * Stepped in slices of at most 8 ms, so a dropped frame slows the picture down
 * rather than blowing the spring up.
 */
export interface SpringConfig {
  /** Natural frequency, rad/s: how quickly it gets there. */
  omega: number;
  /** 1 settles without passing the target; below 1 passes it. */
  zeta: number;
}

export const SETTLE: SpringConfig = { omega: 13, zeta: 1 };
export const SEAT: SpringConfig = { omega: 15, zeta: 0.72 };

const SLICE = 0.008;

export class Spring {
  value: number;
  velocity = 0;
  target: number;
  constructor(
    value: number,
    /** How close counts as arrived, in the value's own unit. */
    private readonly epsilon: number,
    public config: SpringConfig = SETTLE,
  ) {
    this.value = value;
    this.target = value;
  }

  get resting(): boolean {
    return this.value === this.target && this.velocity === 0;
  }

  /** Jump there: reduced motion, a resize, the first frame of a screen. */
  snap(to: number = this.target): void {
    this.target = to;
    this.value = to;
    this.velocity = 0;
  }

  step(seconds: number): void {
    if (this.resting) return;
    const { omega, zeta } = this.config;
    let left = seconds;
    while (left > 1e-6) {
      const dt = Math.min(SLICE, left);
      const pull = omega * omega * (this.target - this.value) - 2 * zeta * omega * this.velocity;
      this.velocity += pull * dt;
      this.value += this.velocity * dt;
      left -= dt;
    }
    if (
      Math.abs(this.target - this.value) < this.epsilon &&
      Math.abs(this.velocity) < this.epsilon * omega
    )
      this.snap();
  }
}
