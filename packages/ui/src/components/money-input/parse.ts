/**
 * Text ↔ decimal string for amount fields. No `Number` anywhere: the value the
 * field emits is the exact string the domain's `Money.parse` accepts (ADR 0001).
 */
export function parseAmountInput(
  raw: string,
  scale: number,
  allowNegative: boolean,
  locale: 'ru' | 'en' = 'ru',
): string | null {
  const text = raw.trim().replace(/^−/, '-');
  if (text === '') return '';
  const negative = text.startsWith('-');
  if (negative && !allowNegative) return null;
  let digits = text.replace(/^[+-]/, '');

  // A lone English thousands group could also be a decimal comma, but
  // only if the currency permits three fractional digits.
  if (locale === 'en' && scale >= 3 && /^[1-9]\d{0,2},\d{3}$/.test(digits)) return null;
  if (locale === 'en' && /^[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/.test(digits)) {
    digits = digits.replaceAll(',', '');
  } else if (/^[1-9]\d{0,2}([ \u00a0\u202f]\d{3})+([.,]\d*)?$/.test(digits)) {
    digits = digits.replace(/[ \u00a0\u202f]/g, '');
  }
  const match = /^(\d*)(?:[.,](\d*))?$/.exec(digits);
  if (!match) return null;
  const [, whole = '', fraction = ''] = match;
  if ((!whole && !fraction) || fraction.length > scale) return null;
  const integer = whole.replace(/^0+(?=\d)/, '') || '0';
  return `${negative ? '-' : ''}${integer}${fraction ? `.${fraction}` : ''}`;
}

/** Grouped digits with the locale's separators; the fraction is kept as typed, never rounded. */
export function formatAmountInput(decimal: string, locale: 'ru' | 'en', scale = 2): string {
  if (decimal === '') return '';
  const [intPart, frac] = decimal.replace('-', '').split('.') as [string, string | undefined];
  // Keep the text copyable when a single comma would be ambiguous on paste.
  if (locale === 'en' && scale >= 3 && frac === undefined && intPart.length <= 6) return decimal;
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, locale === 'ru' ? ' ' : ',');
  const sep = locale === 'ru' ? ',' : '.';
  const sign = decimal.startsWith('-') ? '-' : '';
  return frac === undefined ? `${sign}${grouped}` : `${sign}${grouped}${sep}${frac}`;
}
