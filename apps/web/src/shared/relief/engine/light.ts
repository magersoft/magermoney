/**
 * The light of the scene, worked out from the months themselves. One lamp
 * stands low beside the body, so a high month keeps the light off the lower
 * ones behind it: a fall in the money is a place the light does not reach.
 *
 * Only shade is decided here. Heights, widths and the scale are `layout.ts`'s,
 * and nothing in the light moves them.
 */
import type { ReliefBox, ReliefSlot } from '../layout';

export interface Lamp {
  /** Px across the stage and px above the zero line. */
  x: number;
  y: number;
}

/** The edge of the shade where there is none: far below anything drawn. */
export const UNSHADED = -10_000;

/**
 * Where the lamp stands. At rest it is off the stage to the left, a little
 * over the highest month, so the shade of a peak is years long. While a month
 * is read it hangs over that one.
 *
 * `top` is the end of the scale in px, not the highest month: the light says no
 * more of the amounts than the heights already do.
 */
export function lampAt(
  reading: number | null,
  top: number,
  box: Pick<ReliefBox, 'from' | 'to'>,
): Lamp {
  if (reading !== null) return { x: reading, y: top * 1.45 };
  return { x: box.from - (box.to - box.from) * 0.3, y: top * 1.06 };
}

/**
 * How high the shade stands at the left and at the right edge of every month,
 * px from the zero line, two numbers a month. A month is shaded by what stands
 * between it and the lamp, by the far corner of its top, and never by itself.
 */
export function castShade(
  slots: readonly ReliefSlot[],
  heights: ArrayLike<number>,
  lamp: Lamp,
  out: Float32Array,
): void {
  const side = (from: number, to: number, step: 1 | -1) => {
    /* The lowest ray that still clears everything passed so far, px down for each px away. */
    let ray = -Infinity;
    for (let i = from; i !== to; i += step) {
      const { x, half } = slots[i]!;
      const near = (x - step * half - lamp.x) * step;
      const far = (x + step * half - lamp.x) * step;
      const at = (away: number) =>
        ray === -Infinity ? UNSHADED : lamp.y + ray * Math.max(0, away);
      out[i * 2] = at(step === 1 ? near : far);
      out[i * 2 + 1] = at(step === 1 ? far : near);
      if (far > 0.01) ray = Math.max(ray, (heights[i]! - lamp.y) / far);
    }
  };
  let first = slots.findIndex((s) => s.x + s.half > lamp.x);
  if (first === -1) first = slots.length;
  /* The month the lamp hangs over begins both ways, and is in the light itself. */
  const under = first < slots.length && slots[first]!.x - slots[first]!.half <= lamp.x;
  side(first, slots.length, 1);
  side(under ? first : first - 1, -1, -1);
}
