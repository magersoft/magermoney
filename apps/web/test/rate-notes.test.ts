import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { extraRateNotes, rateNotes } from '../src/modules/rates/application/rate-notes.js';

const at = (date: string, ...bases: string[]) => bases.map((base) => ({ base, date }));
const OLD = '2026-12-01';
const NOW = '2026-12-31';

describe('the rates a second sum adds to the notes above it', () => {
  beforeEach(() => void vi.useFakeTimers({ now: new Date(2026, 11, 31, 12) }));
  afterEach(() => void vi.useRealTimers());

  const extra = (rows: { base: string; date: string }[], own: string[], outside: string[]) =>
    extraRateNotes(rows, outside, 'USD', rateNotes(rows, own, 'USD'));

  it('names a stale currency even when the one above is of the same day', () => {
    expect(extra(at(OLD, 'EUR', 'RUB'), ['EUR'], ['RUB'])).toEqual([{ date: OLD, codes: ['RUB'] }]);
  });

  it('names every stale one that is not above, each under its day, and none twice', () => {
    const rows = [...at(OLD, 'EUR', 'GBP', 'RUB'), ...at('2026-12-10', 'GEL', 'KZT')];
    expect(extra(rows, ['EUR', 'KZT'], ['EUR', 'RUB', 'GBP', 'GEL', 'KZT'])).toEqual([
      { date: OLD, codes: ['GBP', 'RUB'] },
      { date: '2026-12-10', codes: ['GEL'] },
    ]);
    expect(extra(rows, ['EUR'], ['EUR'])).toEqual([]);
  });

  it('says the day of a fresh one only when it is not above', () => {
    const rows = [...at(NOW, 'EUR', 'RUB'), ...at('2026-12-30', 'GEL')];
    expect(extra(rows, ['EUR'], ['RUB'])).toEqual([]);
    expect(extra(rows, ['EUR'], ['GEL'])).toEqual([{ date: '2026-12-30', codes: ['GEL'] }]);
    expect(extra(rows, [], ['RUB'])).toEqual([{ date: NOW, codes: ['RUB'] }]);
  });

  it('names the currency on show when only the second sum is converted to it', () => {
    const rows = at(OLD, 'EUR', 'RUB');
    expect(extraRateNotes(rows, ['RUB'], 'EUR', [])).toEqual([
      { date: OLD, codes: ['EUR', 'RUB'] },
    ]);
  });
});
