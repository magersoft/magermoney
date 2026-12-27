/**
 * Display formatting for amounts. Never arithmetic: the exact value lives in
 * `Money` (decimal end to end, ADR 0001) and only reaches here to be shown.
 */

import type { Decimal, Money } from '@magermoney/domain';
import { formatAmountLockup, plainAmount } from '@magermoney/ui';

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
  /** Symbol for a non-ISO currency; `null` keeps the code itself. */
  symbol?: string | null;
  showCode?: boolean;
  signed?: boolean;
  /** Replaces the digits with a mask, keeping the currency legible. */
  hide?: boolean;
}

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
  const parts = formatAmountLockup(opts.hide ? '0' : amount, {
    code,
    locale,
    scale,
    signed: opts.signed,
    showCode: opts.showCode,
    symbol: opts.symbol ?? (iso ? undefined : null),
  });
  return plainAmount(opts.hide ? { ...parts, integer: '••••', fraction: null } : parts);
}

/** A price per unit can be much smaller than the quote currency's smallest coin. */
export function formatRate(rate: Decimal, locale: MoneyLocale, realised = false): string {
  return new Intl.NumberFormat(locale, {
    minimumSignificantDigits: realised ? 4 : 1,
    maximumSignificantDigits: realised ? 4 : 6,
    roundingMode: 'halfExpand',
  }).format(rate.toFixed() as Intl.StringNumericLiteral);
}

/** An amount in running text, still in its own currency. */
export function formatOwnMoney(money: Money, locale: MoneyLocale): string {
  return formatMoney(money.toString(), money.currency.code, locale, money.currency);
}
