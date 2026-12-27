/**
 * Where every month of the relief stands, in px: the pure geometry behind both
 * the flat drawing and the WebGL scene (docs/design/direction.md, «Рельеф»).
 *
 * One rule, kept here so neither picture can break it: height is money, on one
 * linear scale that starts at zero, and the end of the scale is written beside
 * it. Nothing is enlarged to be seen. A currency worth less than a pixel is
 * not there, and its amount is in the text.
 *
 * Amounts arrive as floats, because a pixel is one (ADR 0001).
 */

export interface ReliefTint {
  l: number;
  c: number;
  h: number;
}

export interface ReliefLayer {
  /** The currency; null for a month that is known only as a total. */
  code: string | null;
  /** In the display currency. Below zero for a debt: it goes down from the zero line. */
  value: number;
}

export interface ReliefMonth {
  id: string;
  /** `open` is now, not closed yet; `gap` is a month nothing is known about. */
  state: 'closed' | 'open' | 'gap';
  layers: readonly ReliefLayer[];
}

export interface ReliefBody {
  /** Oldest first, one for every month, gaps included. */
  months: readonly ReliefMonth[];
  /** The top of the scale and how far it goes below zero (0 or more), in money. */
  limit: number;
  depth: number;
}

export interface ReliefBox {
  width: number;
  height: number;
  /** The first and the last px months may take. */
  from: number;
  to: number;
  /** The zero line, px from the bottom, and px for one unit of money. */
  zero: number;
  perUnit: number;
  /** How far the far edge of the body is seen to the right of the near one, and above it. */
  lean: { x: number; y: number };
}

/** A body of a few months keeps a year's room: the rest is visibly not there yet. */
export const LEAST_MONTHS = 12;

const STEPS = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];

/** The round amount a scale ends at: the smallest that everything fits under. */
export function niceLimit(top: number): number {
  if (!(top > 0)) return 0;
  const power = 10 ** Math.floor(Math.log10(top));
  const step = STEPS.find((s) => s * power >= top * (1 - 1e-9)) ?? 10;
  return step * power;
}

/** The scale a body needs: every month on it, today included. */
export function reliefScale(months: readonly ReliefMonth[]): { limit: number; depth: number } {
  let up = 0;
  let down = 0;
  for (const m of months) {
    let above = 0;
    let below = 0;
    for (const { value } of m.layers) {
      if (value > 0) above += value;
      else below -= value;
    }
    up = Math.max(up, above);
    down = Math.max(down, below);
  }
  return { limit: niceLimit(up), depth: niceLimit(down) };
}

export function reliefBox(
  width: number,
  height: number,
  body: Pick<ReliefBody, 'limit' | 'depth'>,
  gutter = 16,
): ReliefBox {
  const wide = width >= 640;
  const lean = wide ? { x: 13, y: 11 } : { x: 8, y: 7 };
  /* Room for the scale's own label above, and for the years below. */
  const above = lean.y + 20;
  const below = 24;
  const span = body.limit + body.depth;
  const perUnit = span > 0 ? Math.max(0, height - above - below) / span : 0;
  return {
    width,
    height,
    from: gutter,
    to: Math.max(gutter, width - gutter - lean.x),
    zero: below + body.depth * perUnit,
    perUnit,
    lean,
  };
}

export interface ReliefSlot {
  /** The middle of the month and half its width, px. */
  x: number;
  half: number;
}

/** How wide the month being read opens, at least: wide enough to see its layers. */
const OPEN = 22;

/**
 * The months across the stage. The one being read opens and its neighbours
 * make room, so ten years on a phone, three px each, can still be read one by
 * one. Only widths change: heights and the zero line never do.
 *
 * `focus` is a place among the months, between two of them while a finger
 * moves; `open` is how far they have parted, 0 to 1.
 */
export function spreadMonths(
  count: number,
  box: Pick<ReliefBox, 'from' | 'to'>,
  focus: number,
  open: number,
): ReliefSlot[] {
  const slots = Math.max(count, LEAST_MONTHS);
  const pitch = (box.to - box.from) / slots;
  const extra = (Math.max(0, OPEN - pitch) + pitch * 0.16) * open;
  const weights: number[] = [];
  let sum = 0;
  for (let i = 0; i < slots; i += 1) {
    /* Fewer months than a year stand at the end, next to now. */
    const away = i - (slots - count) - focus;
    const w = pitch + extra * Math.exp(-(away * away) / 1.1);
    weights.push(w);
    sum += w;
  }
  const fit = sum > 0 ? (box.to - box.from) / sum : 0;
  const placed: ReliefSlot[] = [];
  let x = box.from;
  for (let i = 0; i < slots; i += 1) {
    const w = weights[i]! * fit;
    const away = Math.abs(i - (slots - count) - focus);
    const air = Math.min(2.5, Math.max(0, (w - 8) * 0.14)) + open * 3 * Math.exp(-away * away * 2);
    if (i >= slots - count) placed.push({ x: x + w / 2, half: Math.max(0.35, (w - air) / 2) });
    x += w;
  }
  return placed;
}

/** The month under a finger: by the even grid, so what opens never slips away from it. */
export function monthAt(x: number, count: number, box: Pick<ReliefBox, 'from' | 'to'>): number {
  const slots = Math.max(count, LEAST_MONTHS);
  const at = Math.floor(((x - box.from) / (box.to - box.from)) * slots) - (slots - count);
  return Math.min(count - 1, Math.max(0, at));
}

export interface PlacedLayer {
  id: string;
  month: number;
  code: string | null;
  /** Px from the zero line, `low` below `high`. */
  low: number;
  high: number;
  /** The highest of its month: the one whose top takes the light. */
  top: boolean;
  open: boolean;
}

/**
 * Every layer of every month, stacked from zero in one order for all months.
 * With `only` one currency is taken out of the pile: it stands on zero itself,
 * so its own history can be read, and the others are given no height.
 */
export function placeLayers(
  body: ReliefBody,
  perUnit: number,
  only: string | null = null,
): PlacedLayer[] {
  const placed: PlacedLayer[] = [];
  body.months.forEach((m, month) => {
    let up = 0;
    let down = 0;
    let highest: PlacedLayer | null = null;
    for (const { code, value } of m.layers) {
      const size = (only !== null && code !== only ? 0 : Math.abs(value)) * perUnit;
      const layer: PlacedLayer = {
        id: `${m.id}:${code ?? ''}`,
        month,
        code,
        low: value < 0 ? -(down + size) : up,
        high: value < 0 ? -down : up + size,
        top: false,
        open: m.state === 'open',
      };
      if (value < 0) down += size;
      else up += size;
      if (size > 0 && value > 0) highest = layer;
      placed.push(layer);
    }
    if (highest) (highest as PlacedLayer).top = true;
  });
  return placed;
}

/** How high each month stands in all, px: the outline left when one currency is taken out. */
export function outline(body: ReliefBody, perUnit: number): number[] {
  return body.months.map(
    (m) => m.layers.reduce((sum, l) => sum + Math.max(0, l.value), 0) * perUnit,
  );
}

/** Amounts are hidden: as many months, all alike, so the picture tells nothing. */
export function maskRelief(body: ReliefBody): ReliefBody {
  return {
    limit: 1,
    depth: 0,
    months: body.months.map((_, i) => ({
      id: `masked-${i}`,
      state: 'closed',
      layers: [{ code: null, value: 0.5 }],
    })),
  };
}
