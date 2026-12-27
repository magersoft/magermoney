/**
 * The shaft, as numbers: where each disc sits on it and how big it is.
 *
 * The one picture the product draws of money is a body made of discs threaded
 * on a shaft (docs/design/direction.md, «Вал»). A screen says what a disc is —
 * a currency, a month — and this file says where it goes, in fractions of the
 * body's length and radius. The WebGL scene and the flat drawing that stands in
 * for it are both made from these numbers, so they can never disagree.
 *
 * Drawing only. Nothing here is an amount: a weight is a share that has already
 * lost its currency and its precision (ADR 0001), and no number from this file
 * is ever shown as text.
 */

/** A colour as the card palette keeps it, so a disc is the colour of its card. */
export interface ShaftTint {
  l: number;
  c: number;
  h: number;
}

interface DiscBase {
  id: string;
  tint: ShaftTint;
  /** Cut like the edge of a coin. The app gives it to crypto. */
  knurled?: boolean;
}

/** A disc whose thickness is its share of the whole. Every one has the same radius. */
export interface ShareDisc extends DiscBase {
  /** Any positive size; only the proportion between discs matters. */
  weight: number;
}

/** A disc that fills one of a fixed number of places. Its radius is its size. */
export interface SlotDisc extends DiscBase {
  /** Zero-based place on the shaft. */
  slot: number;
  /** 0..1 of the tallest thing the body can hold. */
  height: number;
}

/** One reason the length changed: what was put aside, or what the rates did. Negative is a loss. */
export interface ChangeMove extends DiscBase {
  amount: number;
}

/**
 * A body read by its length. It comes in from beyond the near edge of the
 * stage, is marked where it ended at `before`, and goes on or stops short from
 * there: a gain is a disc put on, a loss is the length turned down to a neck.
 */
export interface ChangeBody {
  kind: 'change';
  before: number;
  /** What it came to at earlier closes, oldest first: the body is cut there. */
  cuts: readonly number[];
  /** The metal of what was there before. */
  tint: ShaftTint;
  moves: readonly ChangeMove[];
  /** The end is a close as well, so it gets a mark of its own. */
  closed?: boolean;
}

export type ShaftBody =
  | { kind: 'shares'; discs: readonly ShareDisc[] }
  | { kind: 'slots'; slots: number; discs: readonly SlotDisc[] }
  | ChangeBody;

/** A disc in its place. `from`/`to` run 0..1 along the body, `radius` 0..1 of its full radius. */
export interface PlacedDisc {
  id: string;
  from: number;
  to: number;
  radius: number;
  tint: ShaftTint;
  knurled: boolean;
  /** Nothing is picked, or this one is. */
  lit: boolean;
  /** It came after the mark: put on, or turned down. What an opening plays. */
  arrives?: 'added' | 'cut';
}

/** The parting between two discs, and the wider one on either side of the picked disc. */
const PARTING = 0.014;
const PICKED_PARTING = 0.04;
/** A currency worth a tenth of a percent is still held: it keeps a sliver that can be seen. */
const MIN_THICKNESS = 0.024;
/** A month with almost nothing on the account is still a month, and is wider than the shaft. */
const MIN_RADIUS = 0.16;
/** The rest of the body stands a little lower than the disc being read. */
const RESTING_RADIUS = 0.92;

function placeShares(discs: readonly ShareDisc[], active: string | null): PlacedDisc[] {
  const drawable = discs.filter((d) => Number.isFinite(d.weight) && d.weight > 0);
  if (drawable.length === 0) return [];
  const picked = drawable.findIndex((d) => d.id === active);
  const partingAfter = (i: number) =>
    picked === -1 || (i !== picked && i !== picked - 1) ? PARTING : PICKED_PARTING;

  let partings = 0;
  for (let i = 0; i < drawable.length - 1; i += 1) partings += partingAfter(i);
  const room = 1 - partings;

  /*
   * The slivers are held up to the minimum, and what that costs is taken from
   * the discs above it in proportion, so the big ones still read against each
   * other. Several passes, because paying for one sliver can make another.
   */
  const total = drawable.reduce((sum, d) => sum + d.weight, 0);
  const share = drawable.map((d) => (d.weight / total) * room);
  const floor = Math.min(MIN_THICKNESS, room / drawable.length);
  const held = new Set<number>();
  for (;;) {
    const free = room - held.size * floor;
    const freeWeight = drawable.reduce((sum, d, i) => (held.has(i) ? sum : sum + d.weight), 0);
    let changed = false;
    drawable.forEach((d, i) => {
      if (held.has(i)) return;
      share[i] = (d.weight / freeWeight) * free;
      if (share[i]! < floor) {
        held.add(i);
        share[i] = floor;
        changed = true;
      }
    });
    if (!changed) break;
  }

  let at = 0;
  return drawable.map((d, i) => {
    const from = at;
    const to = from + share[i]!;
    at = to + partingAfter(i);
    const lit = picked === -1 || i === picked;
    return {
      id: d.id,
      from,
      to,
      radius: picked !== -1 && i !== picked ? RESTING_RADIUS : 1,
      tint: d.tint,
      knurled: d.knurled ?? false,
      lit,
    };
  });
}

function placeSlots(
  slots: number,
  discs: readonly SlotDisc[],
  active: string | null,
): PlacedDisc[] {
  if (slots <= 0) return [];
  const pitch = 1 / slots;
  return discs
    .filter((d) => d.slot >= 0 && d.slot < slots && Number.isFinite(d.height))
    .map((d) => ({
      id: d.id,
      from: d.slot * pitch + pitch * 0.09,
      to: (d.slot + 1) * pitch - pitch * 0.09,
      radius: MIN_RADIUS + (1 - MIN_RADIUS) * Math.min(1, Math.max(0, d.height)),
      tint: d.tint,
      knurled: d.knurled ?? false,
      lit: active === null || d.id === active,
    }));
}

/** Where the mark of the close stands on the stage, unless what came after needs the room. */
const MARK_AT = 0.5;
/** A stage's length is at least this much of the capital, so that a small change looks small. */
const WINDOW = 0.12;
const FAR_END = 0.88;
const NEAR_END = 0.16;
/** What is left of a length that was lost: wider than the shaft, plainly not the body. */
const NECK = 0.44;
/** The mark is a collar, a little proud of the body. */
const COLLAR = { half: 0.005, radius: 1.07 };
const COLLAR_TINT: ShaftTint = { l: 0.42, c: 0.02, h: 265 };
/** How far beyond the near edge the body starts, so that its first face is never seen. */
const OFF_STAGE = -0.6;

const finite = (n: number) => (Number.isFinite(n) ? n : 0);

function changeScale(body: ChangeBody) {
  const before = Math.max(0, finite(body.before));
  const moves = body.moves.map((m) => finite(m.amount));
  const gains = moves.reduce((sum, m) => sum + Math.max(0, m), 0);
  const losses = moves.reduce((sum, m) => sum + Math.max(0, -m), 0);
  /* With no body to run off the stage there is nothing to keep room for before the mark. */
  const mark = before > 0 ? MARK_AT : NEAR_END;
  const length = Math.max(
    WINDOW * Math.max(before, before + gains - losses),
    gains / (FAR_END - mark),
    before > 0 ? (losses - gains) / (mark - NEAR_END) : 0,
    Number.MIN_VALUE,
  );
  return { before, gains, losses, mark, length };
}

/** Where on the stage the last close and the body's end are, 0..1: what a caption stands by. */
export function changeMarks(body: ChangeBody): { mark: number; end: number } {
  const { gains, losses, mark, length } = changeScale(body);
  return { mark, end: mark + (gains - losses) / length };
}

function placeChange(body: ChangeBody, active: string | null): PlacedDisc[] {
  const { before, gains, losses, mark, length } = changeScale(body);
  const at = (value: number) => mark + (value - before) / length;
  const now = before + gains - losses;
  const end = at(now);
  const placed: PlacedDisc[] = [];
  const put = (
    from: number,
    to: number,
    disc: Pick<PlacedDisc, 'id' | 'radius' | 'tint'> & Partial<PlacedDisc>,
  ) =>
    placed.push({ knurled: false, lit: active === null || disc.id === active, ...disc, from, to });

  if (before > 0) {
    const last = Math.min(end, mark);
    let from = OFF_STAGE;
    /* Only a close the capital has grown from is still in the body; a higher one is not. */
    const kept = body.cuts.filter(
      (cut, i) =>
        at(cut) > 0 &&
        at(cut) < last - MIN_THICKNESS &&
        body.cuts.slice(i + 1).every((c) => c > cut),
    );
    [...kept, null].forEach((cut, i) => {
      const to = cut === null ? last : at(cut) - PARTING / 2;
      put(from, to, { id: `before-${kept.length - i}`, radius: 1, tint: body.tint });
      from = to + PARTING;
    });
  }

  /*
   * What was gained goes on from the mark. What was lost is taken off the end:
   * past `end` nothing stands at full width, and each loss holds its own length
   * of the neck. A gain the losses ate is still seen, as neck, past the mark.
   */
  let along = mark;
  for (const m of body.moves) {
    const amount = finite(m.amount);
    if (amount <= 0) continue;
    const to = along + amount / length;
    const whole = Math.min(to, end);
    const kept = whole > along + 1e-9;
    put(along, kept ? whole : to, {
      ...discOf(m),
      radius: kept ? 1 : NECK,
      arrives: 'added',
    });
    along = to;
  }
  let neck = Math.max(end, 0);
  const lost = Math.min(at(before + gains), gains > losses ? Infinity : mark) - neck;
  for (const m of body.moves) {
    const amount = -finite(m.amount);
    if (amount <= 0) continue;
    const to = neck + (amount / losses) * lost;
    put(neck, to, { ...discOf(m), radius: NECK, arrives: 'cut' });
    neck = to;
  }
  return tidyChange(placed, mark, body.closed ? end : null);
}

const discOf = (m: ChangeMove) => ({ id: m.id, tint: m.tint, knurled: m.knurled ?? false });

/** Partings between the pieces, a sliver for the least of them, and the collars. */
function tidyChange(placed: PlacedDisc[], mark: number, closedAt: number | null): PlacedDisc[] {
  const moved = placed.filter((d) => d.arrives);
  const pieces = moved.map((d) => {
    const short = MIN_THICKNESS - (d.to - d.from);
    return short > 0 ? { ...d, to: d.to + short } : d;
  });
  /* A sliver held up to the minimum pushes what stands after it along. */
  pieces.sort((a, b) => a.from - b.from);
  for (let i = 1; i < pieces.length; i += 1) {
    const behind = pieces[i - 1]!.to - pieces[i]!.from;
    if (behind > 0) pieces[i] = shift(pieces[i]!, behind);
  }
  const gap = PARTING / 2;
  const parted = pieces.map((d) => ({ ...d, from: d.from + gap / 2, to: d.to - gap / 2 }));
  const collar = (id: string, x: number): PlacedDisc => ({
    id,
    from: x - COLLAR.half,
    to: x + COLLAR.half,
    radius: COLLAR.radius,
    tint: COLLAR_TINT,
    knurled: false,
    lit: true,
  });
  const body = placed.filter((d) => !d.arrives);
  const marks = body.length > 0 ? [collar('mark', mark)] : [];
  if (closedAt !== null) marks.push({ ...collar('mark-now', closedAt), arrives: 'added' });
  return [...body, ...parted, ...marks];
}

const shift = (d: PlacedDisc, by: number): PlacedDisc => ({
  ...d,
  from: d.from + by,
  to: d.to + by,
});

/** Puts every disc in its place. `active` is the one being read, if any. */
export function placeDiscs(body: ShaftBody, active: string | null = null): PlacedDisc[] {
  if (body.kind === 'shares') return placeShares(body.discs, active);
  if (body.kind === 'slots') return placeSlots(body.slots, body.discs, active);
  return placeChange(body, active);
}

/**
 * The same body with nothing to read off it: every disc alike, in an order that
 * says nothing either. What a scene is given while amounts are hidden, so that
 * the picture never tells what the text has been asked not to.
 *
 * Which currencies there are stays visible — the screen names them anyway — but
 * not which is the larger, and not which month was the better one.
 */
export function maskBody(body: ShaftBody): ShaftBody {
  if (body.kind === 'change') return { ...body, before: 1, cuts: [], moves: [], closed: false };
  if (body.kind === 'slots')
    return { ...body, discs: body.discs.map((d) => ({ ...d, height: 0.6 })) };
  return {
    kind: 'shares',
    discs: body.discs
      .filter((d) => Number.isFinite(d.weight) && d.weight > 0)
      .map((d) => ({ ...d, weight: 1 }))
      .sort((a, b) => (a.id < b.id ? -1 : 1)),
  };
}

/** Where the body lies in a stage of a given size, px. */
export interface StageBox {
  radius: number;
  from: number;
  to: number;
}

/** A disc is a circle seen at an angle, so its outline is this much of its radius wider than it. */
export const FACE_REACH = 0.41;

/**
 * Fits the body to its stage: as thick as the height allows and never thicker
 * than looks like a shaft, with the round ends inside the edges.
 */
export function stageBox(width: number, height: number, gutter = 16): StageBox {
  const radius = Math.max(8, Math.min(height * 0.375, width * 0.175));
  const reach = radius * FACE_REACH;
  return { radius, from: gutter + reach, to: Math.max(gutter + reach + 1, width - gutter - reach) };
}

/** The disc under a point `x` px from the stage's left edge, or `null` between them. */
export function discAt(x: number, placed: readonly PlacedDisc[], box: StageBox): string | null {
  const at = (x - box.from) / (box.to - box.from);
  const slack = 0.012;
  const hit = placed.find((d) => at >= d.from - slack && at <= d.to + slack);
  return hit?.id ?? null;
}
