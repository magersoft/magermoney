import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  CurrencyRegistry,
  Decimal,
  RateHistory,
  addDays,
  pickRatesOn,
  type Rate,
} from '../src/index.js';

const reg = CurrencyRegistry.sample();
/* A month of days and a few bases, so rows collide on base and date often. */
const day = fc.integer({ min: 0, max: 30 }).map((n) => addDays('2026-11-01', n));
const row: fc.Arbitrary<Rate> = fc.record({
  base: fc.constantFrom('EUR', 'RUB', 'BTC'),
  quote: fc.constant('USD' as const),
  value: fc.integer({ min: 1, max: 1_000_000 }).map((n) => new Decimal(n).div(1000)),
  date: day,
  source: fc.constantFrom('api' as const, 'manual' as const),
});
const rows = fc.array(row, { maxLength: 12 });

/** `a` would win over `b` under the rule: newer, or the same day and manual against api. */
const beats = (a: Rate, b: Rate) =>
  a.date > b.date || (a.date === b.date && a.source === 'manual' && b.source === 'api');

describe('rate history properties', () => {
  it('picks at most one row per base, never one after the date, and none that another row beats', () => {
    fc.assert(
      fc.property(rows, day, (input, d) => {
        const picked = pickRatesOn(input, d);
        const bases = picked.map((r) => r.base);
        expect(new Set(bases).size).toBe(bases.length);
        for (const p of picked) {
          expect(p.date <= d).toBe(true);
          const rivals = input.filter((r) => r.base === p.base && r.date <= d);
          expect(rivals.some((r) => beats(r, p))).toBe(false);
        }
      }),
    );
  });

  it('picks a row for every base that has one on or before the date', () => {
    fc.assert(
      fc.property(rows, day, (input, d) => {
        const known = new Set(input.filter((r) => r.date <= d).map((r) => r.base));
        expect(new Set(pickRatesOn(input, d).map((r) => r.base))).toEqual(known);
      }),
    );
  });

  it("agrees with pickRatesOn on every day: the table holds exactly the picked rows' values", () => {
    fc.assert(
      fc.property(rows, day, (input, d) => {
        const table = new RateHistory(input, reg).tableOn(d);
        const picked = pickRatesOn(input, d);
        for (const base of ['EUR', 'RUB', 'BTC']) {
          const p = picked.find((r) => r.base === base);
          const got = table.rateOf(base);
          if (p) expect(got._unsafeUnwrap().eq(p.value)).toBe(true);
          else expect(got.isErr()).toBe(true);
        }
      }),
    );
  });
});
