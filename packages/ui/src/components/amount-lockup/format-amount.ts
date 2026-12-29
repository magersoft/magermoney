/**
 * The signature lockup, as data: the symbol that leads, the integer, the
 * fraction that is set smaller, and the code that sometimes has to follow.
 * `AmountLockup.vue` only puts these in spans — the rules live here so they can
 * be read in a test rather than in a rendered tree.
 *
 * Display only, never arithmetic: the exact value lives in `Money` (decimal end
 * to end, ADR 0001) and reaches here as the string it was stored as. It is
 * handed to `Intl` as that string, not as a `Number`, so a balance past 2^53
 * still prints the digits it was given.
 *
 * It is also where amounts are hidden: every string an amount becomes starts
 * here, so while they are hidden the parts hold a mask and no trace of the
 * value, its sign or its length (`lib/amount-privacy.ts`).
 */
import { AMOUNT_MASK, amountsHidden, hiddenAmountLabel } from '../../lib/amount-privacy';

export type AmountLocale = 'ru' | 'en';

export interface AmountLockupOptions {
  /** ISO code or crypto ticker. Case does not matter; it is shown upper. */
  code: string;
  locale?: AmountLocale;
  /**
   * Overrides the resolved symbol. `null` means "this currency has none" and
   * hands the leading place to the code.
   */
  symbol?: string | null;
  /** Fraction digits. Two for fiat; crypto passes its own. */
  scale?: number;
  /** Repeats the code after the number, for a screen where a glyph is shared. */
  showCode?: boolean;
  /** A change, not a balance: a positive value gets an explicit plus. */
  signed?: boolean;
  /** Money on its way in or out, stored without a sign: the plus or the minus is what it does. */
  flow?: 'in' | 'out' | undefined;
}

/**
 * What an amount is, and so its sign and colour (docs/design/direction.md, «Цвет»).
 *
 * - `balance`: what lies somewhere. Ink, no sign but its own minus.
 * - `change`: how much more or less it became. Signed, green or red.
 * - `in`, `out`: money that came or left, or will. A plus in green, a minus in red.
 * - `transfer`: moved between the person's own accounts. Signed, and ink: nothing came or left.
 */
export type AmountVariant = 'balance' | 'change' | 'in' | 'out' | 'transfer';

/** The part of a variant that is in the text. */
export const signOf = (variant: AmountVariant): Pick<AmountLockupOptions, 'signed' | 'flow'> =>
  variant === 'in' || variant === 'out' ? { flow: variant } : { signed: variant !== 'balance' };

export interface AmountLockupParts {
  locale: AmountLocale;
  /** `''`, `'−'` (U+2212) or `'+'` — never the hyphen `Intl` would produce. */
  sign: string;
  /** What stands before the number: the symbol, or the code when there is none. */
  lead: { kind: 'symbol' | 'code'; text: string };
  /** Grouped, in the locale's separators. */
  integer: string;
  /** Decimal separator included — it is set small along with the digits. */
  fraction: string | null;
  /** Qualifies a shared symbol, never repeated when the code already leads. */
  code: string | null;
}

const MINUS = '−';

function intlLocale(locale: AmountLocale): string {
  return locale === 'ru' ? 'ru-RU' : 'en-US';
}

/**
 * The narrow symbol of a currency, or `null` when it has none. `Intl` answers
 * with the code itself for USDT-shaped tickers (and throws outright on a
 * four-letter one), which is exactly the case the lockup renders in mono caps.
 */
export function resolveCurrencySymbol(code: string, locale: AmountLocale = 'en'): string | null {
  return currencySymbol(code, locale, 'narrowSymbol');
}

function currencySymbol(
  code: string,
  locale: AmountLocale,
  display: 'symbol' | 'narrowSymbol',
): string | null {
  const upper = code.toUpperCase();
  if (!/^[A-Z]{3}$/.test(upper)) return null;
  try {
    const symbol = new Intl.NumberFormat(intlLocale(locale), {
      style: 'currency',
      currency: upper,
      currencyDisplay: display,
    })
      .formatToParts(0)
      .find((part) => part.type === 'currency')?.value;
    return symbol && symbol !== upper ? symbol : null;
  } catch {
    return null;
  }
}

export function formatAmountLockup(
  amount: string,
  options: AmountLockupOptions,
): AmountLockupParts {
  const code = options.code.toUpperCase();
  const locale = options.locale ?? 'en';
  const scale = options.scale ?? 2;

  const symbol =
    options.symbol === undefined ? resolveCurrencySymbol(code, locale) : options.symbol;
  const lead: AmountLockupParts['lead'] = symbol
    ? { kind: 'symbol', text: symbol }
    : { kind: 'code', text: code };
  // Where Intl normally qualifies the symbol (CA$ vs $), keep the compact
  // glyph but qualify it with the code. A caller can mark both sides of a pair.
  // For kr, the standard form is the code itself (no symbol).
  const showCode =
    options.showCode ||
    (options.symbol === undefined && symbol && currencySymbol(code, locale, 'symbol') !== symbol);
  const tail = showCode && lead.kind === 'symbol' ? code : null;
  if (amountsHidden())
    return { locale, sign: '', lead, integer: AMOUNT_MASK, fraction: null, code: tail };

  // The domain rounds ties away from zero (Money.round). Intl's halfExpand
  // does the same on the exact decimal string, including a carry into a group.
  const formatter = new Intl.NumberFormat(intlLocale(locale), {
    minimumFractionDigits: Math.min(2, scale),
    maximumFractionDigits: scale,
    roundingMode: 'halfExpand',
  });
  const parts = formatter.formatToParts(amount as Intl.StringNumericLiteral);
  let integer = '';
  let fraction = '';
  for (const part of parts) {
    if (part.type === 'integer' || part.type === 'group') integer += part.value;
    else if (part.type === 'decimal' || part.type === 'fraction') fraction += part.value;
  }

  // A change smaller than the last displayed digit has no sign or colour.
  const zero = !/[1-9]/.test(integer + fraction);
  const negative = parts.some((part) => part.type === 'minusSign') !== (options.flow === 'out');
  return {
    locale,
    sign: zero ? '' : negative ? MINUS : options.signed || options.flow ? '+' : '',
    lead,
    integer,
    fraction: fraction || null,
    code: tail,
  };
}

// The visual lockup leads with the symbol. Russian speech and running text put it after the digits.
export function plainAmount(parts: AmountLockupParts): string {
  const lead = parts.lead.kind === 'symbol' ? parts.lead.text : `${parts.lead.text} `;
  const tail = parts.code ? ` ${parts.code}` : '';
  if (parts.locale === 'ru') {
    return `${parts.sign}${parts.integer}${parts.fraction ?? ''} ${parts.lead.text}${tail}`;
  }
  return `${parts.sign}${lead}${parts.integer}${parts.fraction ?? ''}${tail}`;
}

/**
 * The same for a name only a screen reader gets (`aria-label`): a hidden amount
 * is said in words, since a reader spells the mask as four bullets.
 */
export function spokenAmount(parts: AmountLockupParts, hiddenCode?: string): string {
  if (parts.integer !== AMOUNT_MASK) return plainAmount(parts);
  if (hiddenCode) return `${hiddenAmountLabel()}, ${hiddenCode}`;
  return [hiddenAmountLabel(), parts.lead.text, parts.code].filter(Boolean).join(', ');
}

/**
 * The lockup as one string, for an amount that has no room for its spans: an
 * end of a scale, a second line of a row, a sentence. It keeps the order the
 * lockup has on screen, symbol first in both languages, so the amounts of one
 * screen never read two ways round. Only a screen reader takes `plainAmount`.
 */
export function lockupLabel(parts: AmountLockupParts): string {
  const tail = parts.code ? `\u00a0${parts.code}` : '';
  return `${parts.sign}${parts.lead.text}\u00a0${parts.integer}${parts.fraction ?? ''}${tail}`;
}

/**
 * How wide the lockup sets, in em of its own size, erring on the wide side: a
 * figure of Golos Text is 0.6 em, a grouping space a quarter, and the fraction
 * is all of it at 0.6, a dot of the mask 0.4; a code, before or after, is small capitals. What `HeroAmount` fits a figure to its screen by.
 */
export function amountEms(parts: AmountLockupParts, small = 0.6): number {
  const width = (text: string) =>
    [...text].reduce(
      (sum, c) => sum + (/\d/.test(c) ? 0.6 : /[.,\s]/.test(c) ? 0.27 : c === '•' ? 0.42 : 0.68),
      0,
    );
  const code = (text: string) => text.length * 0.7 * small;
  const lead = parts.lead.kind === 'code' ? code(parts.lead.text) : width(parts.lead.text);
  const trail = parts.code ? 0.15 + code(parts.code) : 0;
  return (
    width(parts.sign) +
    lead +
    0.15 +
    width(parts.integer) +
    small * width(parts.fraction ?? '') +
    trail
  );
}
