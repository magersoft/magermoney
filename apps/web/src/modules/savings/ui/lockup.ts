import type { Money } from '@magermoney/domain';
import type { AmountLocale } from '@magermoney/ui';

/** `Money` as the amount components take it. */
export const lockup = (m: Money, locale: string) => ({
  amount: m.amount.toFixed(),
  code: m.currency.code,
  scale: m.currency.scale,
  locale: locale as AmountLocale,
});

/** The stripes of a month whose figure has the rate moves inside, in the ink they are drawn in. */
export const HATCH =
  'bg-[repeating-linear-gradient(135deg,currentColor_0_1.5px,transparent_1.5px_4px)] shadow-[inset_0_0_0_1.5px_currentColor]';
/** A drawn amount keeps its ink where the system picks the colours: a fill would be gone. */
export const INK_KEPT = 'forced-colors:text-[CanvasText] forced-colors:forced-color-adjust-none';
