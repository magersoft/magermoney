import type { Currency } from '@magermoney/domain';
import { formatMoney, type MoneyLocale } from '@/shared/money/format';
import { scaleEnd } from './layout';

/** The end of a scale, written in the order every amount beside it is set in. */
export function scaleLabel(
  value: number,
  currency: Currency | null,
  locale: MoneyLocale,
  signed = false,
): string {
  if (!currency) return '';
  const { amount, scale } = scaleEnd(value, currency.scale);
  return formatMoney(amount, currency.code, locale, {
    kind: currency.kind,
    scale,
    signed,
    order: 'label',
  });
}
