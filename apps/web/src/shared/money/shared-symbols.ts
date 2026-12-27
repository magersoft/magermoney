import { resolveCurrencySymbol } from '@magermoney/ui';
import type { MoneyLocale } from './format';

/**
 * Which currencies of a screen need their code beside the amount: the ones
 * whose sign another currency on the same screen also uses. A code is there to
 * tell two dollars apart; beside a sign nothing else has, it is noise.
 *
 * Answers `showCode` of the lockups. A sign that is not enough even on its own
 * (CAD, KZT) is the formatter's business, on every screen alike.
 */
export function sharedSymbols(
  codes: Iterable<string>,
  locale: MoneyLocale,
): (code: string) => boolean {
  const symbols = [...new Set(codes)].map((code) => resolveCurrencySymbol(code, locale));
  const twins = new Set(symbols.filter((s, i) => s !== null && symbols.indexOf(s) !== i));
  return (code) => twins.has(resolveCurrencySymbol(code, locale));
}
