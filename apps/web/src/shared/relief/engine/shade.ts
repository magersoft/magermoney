import { oklab } from '@/shared/scene/colour';

type Rgb = readonly [number, number, number];

/** What the deepest shade of the scene leaves of a colour. */
const DEEPEST = 0.62;
/** How much nearer to its own colour than to the next one a shaded layer has to stay. */
const OWN = 0.85;

const apart = (a: Rgb, b: Rgb) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/**
 * How dark a layer may get: the part of its light the shade leaves it, 0..1.
 *
 * Dimmed alike, one currency turns into another one: copper into rust, amber
 * into copper. So each goes down only as far as it is still itself among all
 * the colours a layer can have. The shader multiplies by nothing lower.
 */
export function shadeDepth(own: Rgb, palette: readonly Rgb[]): number {
  const key = oklab(own);
  const others = palette.map(oklab).filter((other) => apart(key, other) > 1e-4);
  let depth = 1;
  while (depth - 0.01 >= DEEPEST) {
    const next = depth - 0.01;
    const seen = oklab([own[0] * next, own[1] * next, own[2] * next]);
    const lost = apart(seen, key);
    if (others.some((other) => lost > OWN * apart(seen, other))) break;
    depth = next;
  }
  return depth;
}
