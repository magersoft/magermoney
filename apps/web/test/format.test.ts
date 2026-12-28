import { describe, expect, it } from 'vitest';
import { Decimal, Money } from '@magermoney/domain';
import { bindAmountPrivacy } from '@magermoney/ui';
import { formatMoney, formatQuote, formatRate } from '../src/shared/money/format.js';

/**
 * `Intl` separates groups and the currency symbol with non-breaking spaces.
 * They are the correct output, and unreadable in an assertion, so the spaces
 * are normalised here rather than the expectations weakened.
 */
function fmt(...args: Parameters<typeof formatMoney>): string {
  return formatMoney(...args).replace(/ | /g, ' ');
}

const hideAmounts = () =>
  bindAmountPrivacy({
    hidden: () => true,
    label: () => 'Amount hidden',
    reveal: () => '',
    ask: () => {},
  });

describe('formatMoney', () => {
  it('keeps the last cent beyond binary precision, including a half-up carry', () => {
    expect(fmt('9007199254740993.125', 'EUR', 'ru')).toBe('€ 9 007 199 254 740 993,13');
    expect(fmt('-9007199254740993.995', 'USD', 'en')).toBe('−$ 9,007,199,254,740,994.00');
  });

  it('honours the catalogue scale, suppresses rounded signs and distinguishes shared symbols', () => {
    expect(fmt('-0.004', 'EUR', 'ru')).toBe('€ 0,00');
    expect(fmt('12.3455', 'USD', 'en', { scale: 3 })).toBe('$ 12.346');
    expect(fmt('12.5', 'JPY', 'en', { scale: 0 })).toBe('¥ 13');
    expect(fmt('12', 'CAD', 'en')).toBe('$ 12.00 CAD');
    expect(fmt('12', 'USD', 'ru', { showCode: true })).toBe('$ 12,00 USD');
  });

  it.each([
    ['ru', '¥ 13', '€ 1 234,50', '$ 12,346', 'BTC 0,00000001'],
    ['en', '¥ 13', '€ 1,234.50', '$ 12.346', 'BTC 0.00000001'],
  ] as const)(
    'uses the catalogue scale at 0, 2, 3 and 8 digits in %s',
    (locale, zero, two, three, eight) => {
      expect(fmt('12.5', 'JPY', locale, { scale: 0 })).toBe(zero);
      expect(fmt('1234.5', 'EUR', locale, { scale: 2 })).toBe(two);
      expect(fmt('12.3455', 'USD', locale, { scale: 3 })).toBe(three);
      expect(fmt('0.00000001', 'BTC', locale, { kind: 'crypto', scale: 8 })).toBe(eight);
    },
  );

  it('keeps codes for currencies whose usual symbol is the code itself', () => {
    expect(fmt('100', 'SEK', 'ru')).toBe('kr 100,00 SEK');
    expect(fmt('100', 'NOK', 'en')).toBe('kr 100.00 NOK');
  });

  it('keeps a mask through a language change, including the sign and separators', () => {
    hideAmounts();
    expect(fmt('-1234.5', 'EUR', 'ru', { signed: true })).toBe('€ ••••');
    expect(fmt('-1234.5', 'EUR', 'en')).toBe('€ ••••');
  });

  it('formats fiat with Intl per locale', () => {
    expect(fmt('1234.5', 'EUR', 'ru')).toBe('€ 1 234,50');
    expect(fmt('1234.5', 'USD', 'en')).toBe('$ 1,234.50');
  });

  it('uses crypto codes even when the catalogue has a symbol for search', () => {
    expect(fmt('0.01570000', 'BTC', 'en', { kind: 'crypto', scale: 8, symbol: '₿' })).toBe(
      'BTC 0.0157',
    );
    expect(fmt('24715', 'USDT', 'ru', { kind: 'crypto', scale: 2, symbol: '₮' })).toBe(
      'USDT 24 715,00',
    );
  });

  it('does not round a three-letter crypto code like fiat', () => {
    // XRP, SOL and TRX are ISO-shaped, so only `kind` tells them apart.
    expect(fmt('0.000001', 'SOL', 'en', { kind: 'crypto', scale: 6 })).toBe('SOL 0.000001');
    expect(fmt('1234.5', 'XRP', 'ru', { kind: 'crypto', scale: 6 })).toBe('XRP 1 234,50');
    expect(fmt('1234.5', 'USD', 'en', { kind: 'fiat' })).toBe('$ 1,234.50');
  });

  it('says a hidden amount in words where only a screen reader listens', () => {
    hideAmounts();
    expect(fmt('1234.5', 'EUR', 'en', { spoken: true })).toBe('Amount hidden, €');
  });
});

it('keeps four significant digits and the locale even on extreme realised rates', () => {
  expect(formatRate(new Decimal('1e-101'), 'ru', true)).toBe('1,000e-101');
  expect(formatRate(new Decimal('2.51e+400'), 'en', true)).toBe('2.510e+400');
});

it('says a price in the order of the language, and shows the sign first', () => {
  const eur = { code: 'EUR', kind: 'fiat', scale: 2 } as const;
  const said = (value: string, locale: 'ru' | 'en', spoken: boolean) =>
    formatQuote(Money.of(value, eur), locale, { spoken }).replace(/\s/g, ' ');
  expect(said('0.8620689', 'ru', false)).toBe('€ 0,862069');
  expect(said('0.8620689', 'ru', true)).toBe('0,862069 €');
  expect(said('0.8620689', 'en', true)).toBe('€0.862069');
  expect(said('1.5e-30', 'ru', false)).toBe('EUR 1,5e-30');
  expect(said('1.5e-30', 'ru', true)).toBe('1,5e-30 EUR');
  hideAmounts();
  expect(said('0.8620689', 'en', true)).toBe('Amount hidden, €');
});

it('hides a rate whatever its size', () => {
  hideAmounts();
  const usd = { code: 'USD', kind: 'fiat', scale: 2 } as const;
  for (const value of ['1.1', '1e-101', '123456789012345678901234', '0'])
    expect([
      formatRate(new Decimal(value), 'en'),
      formatRate(new Decimal(value), 'ru', true),
      formatQuote(Money.of(value, usd), 'en'),
    ]).toEqual(['••••', '••••', '$\u00a0••••']);
});
