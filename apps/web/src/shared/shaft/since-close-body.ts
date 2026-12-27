import type { ChangeBody, ShaftTint } from './layout';

/** Bare metal: what was there before, and everything that is not a currency. */
export const STEEL: ShaftTint = { l: 0.7, c: 0.012, h: 265 };

/**
 * The two reasons money changes, as they look everywhere they are drawn. What a
 * person put aside or took out is their doing and takes the colour of a change;
 * what the rates did is nobody's, so it stays metal and is told by its cut edge.
 */
export const GAINED: ShaftTint = { l: 0.62, c: 0.13, h: 168 };
export const TAKEN: ShaftTint = { l: 0.62, c: 0.17, h: 25 };
export const MARKET: ShaftTint = { l: 0.56, c: 0.02, h: 265 };

export const savedTint = (saved: number): ShaftTint => (saved < 0 ? TAKEN : GAINED);

/** The capital, marked at a close, with what was put aside and what the rates did after it. */
export function sinceCloseBody(of: {
  before: number;
  saved: number;
  rates: number;
  /** What the capital was at the closes before that one, oldest first. */
  closes?: readonly number[];
  /** The end is itself a close: the month's own screen. */
  closed?: boolean;
}): ChangeBody {
  return {
    kind: 'change',
    before: of.before,
    cuts: of.closes ?? [],
    tint: STEEL,
    closed: of.closed ?? false,
    moves: [
      { id: 'saved', amount: of.saved, tint: savedTint(of.saved) },
      { id: 'rates', amount: of.rates, tint: MARKET, knurled: true },
    ],
  };
}
