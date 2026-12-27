import { describe, expect, it } from 'vitest';
import { oldestRate } from '../src/modules/dashboard/application/oldest-rate.js';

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
