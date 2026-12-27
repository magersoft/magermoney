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

export type ShaftBody =
  | { kind: 'shares'; discs: readonly ShareDisc[] }
  | { kind: 'slots'; slots: number; discs: readonly SlotDisc[] };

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

/** Puts every disc in its place. `active` is the one being read, if any. */
export function placeDiscs(body: ShaftBody, active: string | null = null): PlacedDisc[] {
  return body.kind === 'shares'
    ? placeShares(body.discs, active)
    : placeSlots(body.slots, body.discs, active);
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
