import { Decimal, type Money } from '@magermoney/domain';
import { amountsHidden } from '@magermoney/ui';

/**
 * An amount beside the main figure: in whole units, because nobody plans by
 * the cent. Under one unit the cents are all there is, and a coin is never
 * counted in whole ones. Hidden, every amount of a currency is written alike,
 * or the length of the dots would tell a small one.
 */
export function wholeLockup(m: Money): { amount: string; code: string; scale: number } {
  const { code, kind, scale } = m.currency;
  const small = !amountsHidden() && !m.isZero() && m.amount.abs().lt(1);
  return kind === 'crypto' || small
    ? { amount: m.round().toString(), code, scale }
    : { amount: m.amount.toFixed(0, Decimal.ROUND_HALF_UP), code, scale: 0 };
}
