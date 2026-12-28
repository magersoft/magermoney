/**
 * The vessel in pixels of its own figure, one geometry for the flat drawing,
 * the scene and the labels (docs/design/direction.md, «Сосуд»). The figure does
 * not grow with the letters; the labels beside it do.
 */
export const FIGURE = {
  height: 246,
  /** From the foot of the figure to the middle of the bottom ellipse. */
  base: 25,
  /** From the bottom to the rim: the whole plan. */
  depth: 194,
  /** Half the height of the ellipses. */
  ry: 11,
  /** What the glass leaves on each side, for its shadow. */
  pad: 16,
} as const;

/** How far down the figure a share of the plan stands, px. */
export const levelY = (at: number): number => FIGURE.height - FIGURE.base - at * FIGURE.depth;

/** Across, the drawing is a hundred units wide and stretched to the glass: it needs no measuring. */
const W = 100;
/** The near half of the ellipse at a level. */
export const arcPath = (at: number): string =>
  `M0 ${levelY(at)}A${W / 2} ${FIGURE.ry} 0 0 0 ${W} ${levelY(at)}`;
/** The body of liquid between two levels. */
export const bodyPath = (low: number, high: number): string =>
  `${arcPath(low)}V${levelY(high)}A${W / 2} ${FIGURE.ry} 0 0 1 0 ${levelY(high)}Z`;

const GAP = 6;

/**
 * Where each label starts, px from the top. A label wants to stand by what it
 * points at and never comes closer to its neighbour than `GAP`: pushed down by
 * the one above, then up again from the foot of the figure. `lines` is one or
 * two, `rem` the size of the letters; the order is from the top down.
 */
export function placeLabels(
  labels: readonly { at: number; lines: 1 | 2 }[],
  rem: number,
): { top: number; middle: number }[] {
  const line = 1.25 * rem;
  const placed = labels.map((l) => ({
    top: levelY(l.at) - line / 2,
    height: line * l.lines,
  }));
  let floor = 0;
  for (const p of placed) {
    p.top = Math.max(p.top, floor);
    floor = p.top + p.height + GAP;
  }
  let ceiling = FIGURE.height;
  for (const p of placed.toReversed()) {
    p.top = Math.min(p.top, ceiling - p.height);
    ceiling = p.top - GAP;
  }
  return placed.map((p) => ({ top: p.top, middle: p.top + line / 2 }));
}
