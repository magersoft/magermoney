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
  /** The currency; null for a month that is known only as a total, `REST` for what is too thin to have a colour. */
  code: string | null;
  /** In the display currency. Below zero for a debt: it goes down from the zero line. */
  value: number;
}

export interface ReliefMonth {
  id: string;
  /** `open` is now, not closed yet; `gap` is a month nothing is known about. */
  state: 'closed' | 'open' | 'gap';
  /** The first month of a year: light is left before it, so the years can be counted. */
  january?: boolean;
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
  /**
   * Px a layer needs to be a layer of its own. Thinner ones only make the top
   * flicker, and a wide stage has room for more of them than an eye has use for.
   */
  least: number;
  /** How far the far edge of the body is seen to the right of the near one, and above it. */
  lean: { x: number; y: number };
}

/** Several currencies too thin to be told apart, in one layer. */
export const REST = 'rest';

/** A body of a few months keeps a year's room: the rest is visibly not there yet. */
export const LEAST_MONTHS = 12;

const STEPS = [1, 1.2, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 9, 10];

/** The round amount a scale ends at: the smallest that everything fits under. */
export function niceLimit(top: number): number {
  if (!(top > 0)) return 0;
  const power = 10 ** Math.floor(Math.log10(top));
  const step = STEPS.find((s) => s * power >= top * (1 - 1e-9)) ?? 10;
  return step * power;
}

/** The end of a scale as a plain number with the digits it needs, two that count and no more. */
export function scaleEnd(value: number, most: number): { amount: string; scale: number } {
  const size = Math.abs(value);
  const digits = size === 0 || size >= 10 ? 0 : 3 - Math.ceil(Math.log10(size));
  const scale = Math.min(digits, most);
  return { amount: value.toFixed(scale), scale };
}

/**
 * The end of the scale stands clear of the highest month by its upper face, or
 * a month exactly as high as the scale would be drawn past the end of it.
 */
const CLEAR = 1.08;

/** The scale a body needs: every month on it, today included, and the level they are measured against. */
export function reliefScale(
  months: readonly ReliefMonth[],
  level = 0,
): { limit: number; depth: number } {
  let up = level;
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
  return { limit: niceLimit(up * CLEAR), depth: niceLimit(down) };
}

export function reliefBox(
  width: number,
  height: number,
  body: Pick<ReliefBody, 'limit' | 'depth'>,
  gutter = 16,
  /** The height of one line of its labels, which grows with the reader's text size. */
  line = 14,
): ReliefBox {
  const wide = width >= 640;
  /* No deeper: a side reaches over what comes after it, and three months nobody wrote down must still show. */
  const lean = wide ? { x: 16, y: 12 } : { x: 9, y: 8 };
  /* Room for the scale's own label above, and for the years below. */
  const above = lean.y + line + 6;
  const below = line + 10;
  const span = body.limit + body.depth;
  const perUnit = span > 0 ? Math.max(0, height - above - below) / span : 0;
  return {
    width,
    height,
    from: gutter,
    to: Math.max(gutter, width - gutter - lean.x),
    zero: below + body.depth * perUnit,
    perUnit,
    least: wide ? 6 : 3,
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

/** How wide now stays while another month is read: it is what every other one is compared with. */
const NOW = 10;

/**
 * Light between two years, px: enough to count the years by, and no more than
 * a sixth of the stage for all of them together.
 */
function yearGap(across: number, years: number): number {
  return years === 0 ? 0 : Math.min(9, Math.max(4, across * 0.015), across / 6 / years);
}

/**
 * How much room every month asks for, px before they are made to fit. The one
 * being read opens and its neighbours make way, so ten years on a phone, three
 * px each, can still be read one by one.
 *
 * `focus` is a place among the months, between two of them while a finger
 * moves; `open` is how far they have parted, 0 to 1.
 */
export function monthWeights(
  count: number,
  box: Pick<ReliefBox, 'from' | 'to'>,
  focus: number,
  open: number,
): number[] {
  const pitch = (box.to - box.from) / Math.max(count, LEAST_MONTHS);
  const extra = (Math.max(0, OPEN - pitch) + pitch * 0.16) * open;
  const now = Math.max(0, NOW - pitch) * open;
  return Array.from({ length: count }, (_, i) => {
    const away = i - focus;
    return pitch + Math.max(extra * Math.exp(-(away * away) / 1.1), i === count - 1 ? now : 0);
  });
}

/**
 * The months in the room they asked for, years apart. Only widths come out of
 * it: heights and the zero line never change.
 */
export function placeMonths(
  weights: readonly number[],
  box: Pick<ReliefBox, 'from' | 'to'>,
  january: (month: number) => boolean = () => false,
): ReliefSlot[] {
  const count = weights.length;
  const slots = Math.max(count, LEAST_MONTHS);
  const across = box.to - box.from;
  const pitch = across / slots;
  let years = 0;
  for (let i = 1; i < count; i += 1) if (january(i)) years += 1;
  const gap = yearGap(across, years);
  /* Fewer months than a year stand at the end, next to now. */
  const missing = (slots - count) * pitch;
  const sum = weights.reduce((total, w) => total + w, missing);
  const fit = sum > 0 ? Math.max(0, across - gap * years) / sum : 0;
  const opened = Math.max(0, OPEN - pitch) + pitch * 0.16;
  let x = box.from + missing * fit;
  return weights.map((weight, i) => {
    if (i > 0 && january(i)) x += gap;
    const w = weight * fit;
    const parted = Math.min(1.2, Math.max(0, (weight - pitch) / opened));
    const air = Math.min(2.5, Math.max(0, (w - 8) * 0.14)) + 3 * parted * parted;
    x += w;
    return { x: x - w / 2, half: Math.max(0.35, (w - air) / 2) };
  });
}

/** Where the months stand once nothing moves: what the drawing and the marks are placed by. */
export function spreadMonths(
  count: number,
  box: Pick<ReliefBox, 'from' | 'to'>,
  focus: number,
  open: number,
  january: (month: number) => boolean = () => false,
): ReliefSlot[] {
  return placeMonths(monthWeights(count, box, focus, open), box, january);
}

/**
 * The ground, in the stretches where something is known of the money: a month
 * nobody wrote down has none under it, and a month with nothing on the
 * accounts has. That tells the two apart, for neither has any height.
 */
export function groundRuns(
  slots: readonly ReliefSlot[],
  known: (month: number) => boolean,
  box: Pick<ReliefBox, 'from' | 'to'>,
): { from: number; to: number }[] {
  const runs: { from: number; to: number }[] = [];
  let from: number | null = box.from;
  slots.forEach((slot, i) => {
    const edge =
      i === 0
        ? slot.x - slot.half
        : (slots[i - 1]!.x + slots[i - 1]!.half + slot.x - slot.half) / 2;
    if (!known(i) && from !== null) {
      if (edge > from + 2) runs.push({ from, to: edge });
      from = null;
    } else if (known(i) && from === null) from = edge;
  });
  if (from !== null) runs.push({ from, to: box.to });
  return runs;
}

/** How much of the empty place after a month its wall may take. */
const WALL = 0.4;

/**
 * How far to the right the walls of every month are seen, px. A wall leans over
 * what comes after it, and ten years on a phone leave a month less room than
 * that: a place where nothing stands would be painted over with the side of the
 * month before. So there the wall stops early, and the page is seen past it.
 */
export function wallEnds(
  slots: readonly ReliefSlot[],
  stands: (month: number) => boolean,
  lean: ReliefBox['lean'],
): number[] {
  const ends = slots.map(() => Infinity);
  let next = slots.length;
  for (let i = slots.length - 1; i >= 0; i -= 1) {
    if (!stands(i)) continue;
    const right = slots[i]!.x + slots[i]!.half;
    if (next > i + 1) {
      const after = slots[next];
      const last = slots.at(-1)!;
      const free = (after ? after.x - after.half : last.x + last.half) - right;
      ends[i] = right + Math.min(lean.x, free * WALL);
    } else if (next < slots.length) ends[i] = ends[next]!;
    next = i;
  }
  return ends;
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

/** A layer nobody could see, whatever its currency is on other months. */
const HAIR = 2;

/**
 * The currencies thick enough to have a colour, decided once for all months: a
 * currency near the threshold would otherwise have its colour in one month and
 * lose it in the next, and that is a flicker of its own.
 */
function coloured(body: ReliefBody, perUnit: number, least: number): Set<string | null> {
  const seen = new Map<string | null, number[]>();
  for (const m of body.months)
    for (const { code, value } of m.layers) {
      const size = Math.abs(value) * perUnit;
      if (size > 0) seen.set(code, [...(seen.get(code) ?? []), size]);
    }
  const kept = new Set<string | null>();
  for (const [code, sizes] of seen) {
    sizes.sort((a, b) => a - b);
    if (code === null || sizes[Math.floor(sizes.length / 2)]! >= least) kept.add(code);
  }
  return kept;
}

/**
 * One side of a month's pile, without the layers nobody could see: the thin
 * ones go into one, `REST`, and what is a hair even together is added to its
 * neighbour. The pile stays exactly as high as the money.
 */
function foldThin(
  layers: readonly ReliefLayer[],
  perUnit: number,
  kept: Set<string | null>,
): ReliefLayer[] {
  const hair = HAIR / perUnit;
  const seen = layers.filter((l) => kept.has(l.code) && Math.abs(l.value) >= hair);
  if (seen.length === layers.length) return seen;
  const thin = layers.reduce((sum, l) => (seen.includes(l) ? sum : sum + l.value), 0);
  const last = seen.at(-1);
  if (last && Math.abs(thin) < hair)
    return [...seen.slice(0, -1), { ...last, value: last.value + thin }];
  return [...seen, { code: REST, value: thin }];
}

/**
 * Every layer of every month, stacked from zero in one order for all months.
 * With `only` one currency is taken out of the pile: it stands on zero itself,
 * however thin, so its own history can be read, and the others have no height.
 */
export function placeLayers(
  body: ReliefBody,
  { perUnit, least }: Pick<ReliefBox, 'perUnit' | 'least'>,
  only: string | null = null,
): PlacedLayer[] {
  const placed: PlacedLayer[] = [];
  if (!(perUnit > 0)) return placed;
  const kept = coloured(body, perUnit, least);
  body.months.forEach((m, month) => {
    const layers =
      only === null
        ? [
            ...foldThin(
              m.layers.filter((l) => l.value > 0),
              perUnit,
              kept,
            ),
            ...foldThin(
              m.layers.filter((l) => l.value < 0),
              perUnit,
              kept,
            ),
          ]
        : m.layers.filter((l) => l.code === only);
    let up = 0;
    let down = 0;
    let highest: PlacedLayer | null = null;
    for (const { code, value } of layers) {
      const size = Math.abs(value) * perUnit;
      const layer: PlacedLayer = {
        id: `${m.id}:${code ?? ''}:${value < 0 ? 'owed' : 'held'}`,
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

/** How many times an ordinary month's bar may be shorter than the scale before the odd one out leaves it. */
const ODD = 10;
/** Fewer months than this do not say which one of them is ordinary. */
const ENOUGH = 3;

/**
 * Where the scale of the reasons ends: the largest one of all the months, so
 * every bar can be compared with every other. A flat bought once would leave
 * the ordinary months no bar to see, so an amount more than ten times what an
 * ordinary month moves (the middle one of the months' largest reasons) does
 * not set the common scale: its month has one of its own (`reasonReach`).
 */
export function reasonLimit(months: readonly (readonly number[])[]): number {
  const most = months
    .map((reasons) => Math.max(0, ...reasons.map(Math.abs)))
    .filter((a) => a > 0)
    .sort((a, b) => a - b);
  if (most.length === 0) return 0;
  const ordinary = most[Math.floor((most.length - 1) / 2)]!;
  const within = most.length < ENOUGH ? Infinity : ordinary * ODD;
  return niceLimit(
    Math.max(
      ...months
        .flat()
        .map(Math.abs)
        .filter((a) => a <= within),
    ),
  );
}

/**
 * The scale one month's two bars are drawn on: the common one, or, for the odd
 * month past the end of it, one its larger reason fits. Both bars are always
 * whole, so the longer one is always the larger amount.
 */
export const reasonReach = (common: number, reasons: readonly number[]): number =>
  Math.max(common, niceLimit(Math.max(0, ...reasons.map(Math.abs))));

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
