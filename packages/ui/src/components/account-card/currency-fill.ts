/**
 * The colour of a currency, chosen by hand for the currencies the app ships.
 *
 * Colour in this product belongs to money and to nothing else: the interface
 * around it is neutral, and a currency is one colour on its card, on its disc
 * and beside its name (docs/design/direction.md, «Цвет»). That makes these few
 * fills the look of the whole app, and a rule applied to a hue could not carry
 * it: the wheel gave the dollar a red and the euro a green, which side by side
 * on a finance screen say "loss" and "gain" about two balances.
 *
 * So the three currencies most screens are made of are set as a triad — deep
 * teal, ultramarine, copper — and the rest are placed around them. No pure red
 * and no pure green: those belong to a change going down or up.
 *
 * Each fill carries its own ink, and `test/tokens-contrast.test.ts` holds every
 * one to AA through the card's sheen. A code that is not here takes its hue
 * from the wheel in `currency-tint.ts`, as before.
 */
import { currencyHue } from './currency-tint';
import { fillForHue, type CardFill } from './palette';

export const CURRENCY_FILLS: Readonly<Record<string, CardFill>> = {
  USD: { l: 0.475, c: 0.08, h: 200, ink: 'light' }, //  deep teal
  EUR: { l: 0.46, c: 0.19, h: 272, ink: 'light' }, //   ultramarine
  RUB: { l: 0.74, c: 0.15, h: 48, ink: 'dark' }, //     copper
  KZT: { l: 0.75, c: 0.115, h: 228, ink: 'dark' }, //   sky
  UZS: { l: 0.8, c: 0.13, h: 118, ink: 'dark' }, //     lichen
  IDR: { l: 0.76, c: 0.125, h: 0, ink: 'dark' }, //     rose
  EGP: { l: 0.82, c: 0.105, h: 82, ink: 'dark' }, //    sand
  GEL: { l: 0.45, c: 0.155, h: 12, ink: 'light' }, //   wine
  KGS: { l: 0.5, c: 0.13, h: 45, ink: 'light' }, //     rust
  BTC: { l: 0.8, c: 0.165, h: 72, ink: 'dark' }, //     amber
  ETH: { l: 0.47, c: 0.16, h: 300, ink: 'light' }, //   amethyst
  USDT: { l: 0.78, c: 0.12, h: 172, ink: 'dark' }, //   mint
  XRP: { l: 0.44, c: 0.05, h: 250, ink: 'light' }, //   slate
  SOL: { l: 0.76, c: 0.12, h: 305, ink: 'dark' }, //    lilac
  DOGE: { l: 0.86, c: 0.13, h: 95, ink: 'dark' }, //    straw
  PEPE: { l: 0.47, c: 0.11, h: 145, ink: 'light' }, //  moss
  AVAX: { l: 0.49, c: 0.175, h: 28, ink: 'light' }, //  garnet
  ATOM: { l: 0.42, c: 0.1, h: 285, ink: 'light' }, //   iris
  TRX: { l: 0.45, c: 0.17, h: 350, ink: 'light' }, //   plum
};

/** What an account is painted when nobody painted it: the colour of what it holds. */
export function currencyFill(code: string): CardFill {
  return CURRENCY_FILLS[code.toUpperCase()] ?? fillForHue(currencyHue(code));
}
