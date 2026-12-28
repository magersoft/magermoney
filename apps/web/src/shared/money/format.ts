/**
 * Display formatting for amounts. Never arithmetic: the exact value lives in
 * `Money` (decimal end to end, ADR 0001) and only reaches here to be shown.
 *
 * While the person hides amounts, everything here answers with one mask. Call
 * these in a render or a `computed` and the screen follows by itself.
 */

import type { Decimal, Money } from '@magermoney/domain';
import {
  AMOUNT_MASK,
  amountsHidden,
  formatAmountLockup,
  lockupLabel,
  spokenAmount,
} from '@magermoney/ui';

export type MoneyLocale = 'ru' | 'en';

export interface FormatMoneyOptions {
  /**
   * What the code denominates. Three letters are not enough to tell: XRP, SOL
   * and TRX look exactly like ISO-4217 fiat codes and must not be rounded to
   * two decimals. Absent, an ISO-shaped code without a symbol is read as fiat.
   */
  kind?: 'fiat' | 'crypto';
  /** Catalogue scale takes precedence over ICU. */
  scale?: number;
  /** Crypto symbols are for catalogue search. Amounts use the ticker. */
  symbol?: string | null;
  showCode?: boolean;
  signed?: boolean;
  /** Money that comes or goes: the sign is what it does (`AmountVariant`). */
  flow?: 'in' | 'out';
  /**
   * For what is heard and never seen, an `aria-label`: the order of the
   * language («15 000 $»), and a hidden amount in words, not in bullets.
   */
  spoken?: boolean;
}

/**
 * Symbol first in both languages, as in the lockup, in a sentence as well: an
 * amount never reads two ways round on one screen (docs/design/direction.md).
 */
export function formatMoney(
  amount: string,
  code: string,
  locale: MoneyLocale,
  opts: FormatMoneyOptions = {},
): string {
  const iso = opts.kind !== 'crypto' && /^[A-Z]{3}$/.test(code);
  const scale =
    opts.scale ??
    (iso
      ? new Intl.NumberFormat(locale, { style: 'currency', currency: code }).resolvedOptions()
          .maximumFractionDigits
      : 2);
  const parts = formatAmountLockup(amount, {
    code,
    locale,
    scale,
    signed: opts.signed,
    flow: opts.flow,
    showCode: opts.showCode,
    symbol: iso ? (opts.symbol ?? undefined) : null,
  });
  return opts.spoken ? spokenAmount(parts) : lockupLabel(parts);
}

// The catalogue goes up to 18 places. A rate can exceed both that scale
// and Intl's fraction limit, or be too long to fit as a grouped integer.
function compactRate(rate: Decimal, locale: MoneyLocale, realised = false): string | null {
  if (rate.decimalPlaces() <= 18 && rate.e < 18) return null;
  const text = realised ? rate.toExponential(3) : rate.toExponential();
  return locale === 'ru' ? text.replace('.', ',') : text;
}

/** The price of one unit, to six digits; `spoken` as in `formatMoney`. */
export function formatQuote(
  quote: Money,
  locale: MoneyLocale,
  { spoken = false }: Pick<FormatMoneyOptions, 'spoken'> = {},
): string {
  const price = quote.amount.toSignificantDigits(6);
  const compact = compactRate(price, locale);
  if (compact && !amountsHidden())
    return (spoken ? [compact, quote.currency.code] : [quote.currency.code, compact]).join(
      '\u00a0',
    );
  return formatMoney(price.toFixed(), quote.currency.code, locale, {
    ...quote.currency,
    scale: price.decimalPlaces(),
    spoken,
  });
}

/** A price per unit can be much smaller than the quote currency's smallest coin. */
export function formatRate(rate: Decimal, locale: MoneyLocale, realised = false): string {
  if (amountsHidden()) return AMOUNT_MASK;
  const compact = compactRate(rate.toSignificantDigits(realised ? 4 : 6), locale, realised);
  if (compact) return compact;
  return new Intl.NumberFormat(locale, {
    minimumSignificantDigits: realised ? 4 : 1,
    maximumSignificantDigits: realised ? 4 : 6,
    roundingMode: 'halfExpand',
  }).format(rate.toFixed() as Intl.StringNumericLiteral);
}

/** An amount in running text, still in its own currency. */
export function formatOwnMoney(
  money: Money,
  locale: MoneyLocale,
  opts: Pick<FormatMoneyOptions, 'spoken' | 'flow'> = {},
): string {
  return formatMoney(money.toString(), money.currency.code, locale, { ...money.currency, ...opts });
}
