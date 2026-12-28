import { describe, expect, it } from 'vitest';
import { conversionRates, oldestRate } from '../src/modules/rates/application/oldest-rate.js';

const rows = [
  { base: 'BTC', date: '2026-12-27' },
  { base: 'EUR', date: '2026-12-01' },
  { base: 'KZT', date: '2025-01-01' },
];

describe('the oldest rate a total rests on', () => {
  it('is not hidden by a newer one beside it', () => {
    expect(oldestRate(rows, ['BTC', 'EUR'])).toBe('2026-12-01');
  });
  it('leaves out a currency nobody holds, and the dollar, which has no rate', () => {
    expect(oldestRate(rows, ['BTC', 'USD'])).toBe('2026-12-27');
    expect(oldestRate(rows, ['USD'])).toBeNull();
  });
});

describe('rates behind successful conversions', () => {
  it('uses neither side if a quote is missing', () => {
    expect(conversionRates(rows, ['GBP'], 'EUR')).toEqual([]);
    expect(conversionRates(rows, ['BTC'], 'GBP')).toEqual([]);
    expect(conversionRates(rows, ['GBP', 'USD'], 'EUR')).toEqual([rows[1]]);
  });

  it('uses no rate for the same currency or the fixed dollar quote', () => {
    expect(conversionRates(rows, ['EUR'], 'EUR')).toEqual([]);
    const dollar = { base: 'USD', date: '2025-01-01' };
    expect(conversionRates([dollar, ...rows], ['BTC'], 'USD')).toEqual([rows[0]]);
  });

  it('orders ties by code, including the display currency', () => {
    const tied = rows.map((r) => ({ ...r, date: '2026-12-01' }));
    expect(conversionRates([...tied].reverse(), ['EUR', 'KZT', 'KZT'], 'BTC')).toEqual(tied);
  });
});
