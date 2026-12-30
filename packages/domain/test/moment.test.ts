import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isLater, sideOfClose } from '../src/index.js';

const written = (micros: number, digits: 0 | 3 | 6) => {
  const whole = `2026-09-30T09:00:${String(Math.floor(micros / 1_000_000)).padStart(2, '0')}`;
  const part = String(micros % 1_000_000)
    .padStart(6, '0')
    .slice(0, digits);
  return `${whole}${part && '.'}${part}Z`;
};

describe('isLater', () => {
  it('tells two moments apart whatever their precision is', () => {
    expect(isLater('2026-09-30T09:00:00.000001Z', '2026-09-30T09:00:00.000Z')).toBe(true);
    expect(isLater('2026-09-30T09:00:00.000Z', '2026-09-30T09:00:00.000001Z')).toBe(false);
    expect(isLater('2026-09-30T09:00:00.123Z', '2026-09-30T09:00:00.123456Z')).toBe(false);
    expect(isLater('2026-09-30T09:00:00.124Z', '2026-09-30T09:00:00.123456Z')).toBe(true);
    expect(isLater('2026-09-30T09:00:01Z', '2026-09-30T09:00:00.999999Z')).toBe(true);
    expect(isLater('2026-09-30T09:00:00Z', '2026-09-30T09:00:00.000Z')).toBe(false);
  });
  it('orders any two as their microseconds are', () => {
    const micros = fc.integer({ min: 0, max: 5_000_000 });
    const digits = fc.constantFrom(0 as const, 3 as const, 6 as const);
    fc.assert(
      fc.property(micros, micros, digits, digits, (a, b, da, db) => {
        const cut = (x: number, d: number) => Math.floor(x / 10 ** (6 - d)) * 10 ** (6 - d);
        expect(isLater(written(a, da), written(b, db))).toBe(cut(a, da) > cut(b, db));
      }),
    );
  });
  it('keeps a record of the very millisecond of a close before it, as it always was', () => {
    const close = { takenOn: '2026-09-30', takenAt: '2026-09-30T09:00:00.123456Z' };
    const record = { on: '2026-09-30', movesBalance: true };
    expect(sideOfClose(close, { ...record, createdAt: '2026-09-30T09:00:00.123Z' })).toBe('before');
    expect(sideOfClose(close, { ...record, createdAt: '2026-09-30T09:00:00.124Z' })).toBe('after');
  });
});
