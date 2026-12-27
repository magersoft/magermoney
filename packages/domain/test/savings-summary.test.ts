import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  CurrencyRegistry,
  Decimal,
  Money,
  parseMonthKey,
  savingsSummary,
  type MonthResult,
  type YearMonth,
} from '../src/index.js';

const reg = CurrencyRegistry.sample();
const USD = reg.get('USD')._unsafeUnwrap();
const ym = (key: string): YearMonth => parseMonthKey(key)!;
const money = (v: string | null) => (v === null ? null : Money.of(v, USD));

/** A result as the summary reads it: the month, its Saved, its capital and its flags. */
const result = (
  key: string,
  saved: string | null,
  capital: string | null = '1000',
  over: Partial<MonthResult> = {},
): MonthResult => ({
  month: ym(key),
  kind: 'closed',
  capital: money(capital),
  saved: money(saved),
  revaluation: saved === null ? null : Money.zero(USD),
  inflows: null,
  outflows: null,
  plannedOutgo: null,
  includesRevaluation: false,
  window: null,
  comment: null,
  leftAccounts: [],
  unconvertible: { accounts: [], inflows: [], plan: false },
  notConvertible: false,
  ...over,
});
const s = (m: Money | null) => m?.toString() ?? null;

describe('savingsSummary', () => {
  it('covers the year of the latest result, in twelve bars from January', () => {
    const results = [
      result('2025-12', '999'),
      ...Array.from({ length: 11 }, (_, i) =>
        result(`2026-${String(i + 1).padStart(2, '0')}`, '10'),
      ),
    ];
    const summary = savingsSummary(results, USD)!;
    expect(summary.year).toBe(2026);
    expect(summary.bars).toHaveLength(12);
    expect(summary.bars.map((b) => b.month)).toEqual(
      Array.from({ length: 12 }, (_, i) => ({ year: 2026, month: i + 1 })),
    );
    expect(s(summary.bars[0]!.saved)).toBe('10');
    expect(summary.bars[11]!.saved).toBeNull();
    expect(summary.bars[11]!.includesRevaluation).toBe(false);
  });

  it("adds the year's known Saved, averages it over those months and projects the year end from the latest capital", () => {
    const summary = savingsSummary(
      [
        result('2025-12', '999'),
        result('2026-01', '100'),
        result('2026-02', '-50'),
        result('2026-03', '250', '5000'),
      ],
      USD,
    )!;
    expect(s(summary.soFar)).toBe('300');
    expect(s(summary.average)).toBe('100');
    // 5000 + 100 × the nine months left
    expect(s(summary.forecast)).toBe('5900');
    expect(summary.soFar?.currency.code).toBe('USD');
  });

  it('finds the latest result wherever it sits in the list', () => {
    const summary = savingsSummary(
      [result('2026-03', '250', '5000'), result('2025-12', '999', '9999'), result('2026-01', '50')],
      USD,
    )!;
    expect(summary.year).toBe(2026);
    expect(s(summary.forecast)).toBe('6350'); // 5000 + 150 × 9
  });

  it('leaves a month without a known Saved out of the average, not in it as zero', () => {
    const summary = savingsSummary(
      [result('2026-01', null), result('2026-02', '120'), result('2026-04', '60', '3000')],
      USD,
    )!;
    expect(s(summary.average)).toBe('90');
    expect(summary.bars[0]!.saved).toBeNull();
    expect(summary.bars[2]!.saved).toBeNull(); // March was never closed
  });

  it('forecasts December’s capital once December is closed', () => {
    const summary = savingsSummary(
      [result('2026-11', '400', '8000'), result('2026-12', '500', '8500')],
      USD,
    )!;
    expect(s(summary.forecast)).toBe('8500');
  });

  it('has no forecast when the latest capital cannot be shown', () => {
    const summary = savingsSummary([result('2026-01', '100'), result('2026-02', '50', null)], USD)!;
    expect(s(summary.average)).toBe('75');
    expect(summary.forecast).toBeNull();
  });

  it('counts the months of the year whose Saved includes rate moves, and flags their bars', () => {
    const summary = savingsSummary(
      [
        result('2025-11', '1', '1', { includesRevaluation: true }),
        result('2026-01', '100', '1000', { includesRevaluation: true, revaluation: null }),
        result('2026-02', '100', '1000', { includesRevaluation: true, revaluation: null }),
        result('2026-03', '100'),
      ],
      USD,
    )!;
    expect(summary.withRevaluation).toBe(2);
    expect(summary.bars.slice(0, 3).map((b) => b.includesRevaluation)).toEqual([true, true, false]);
  });

  it('has no sum, average or forecast while the year has no known Saved', () => {
    const summary = savingsSummary([result('2025-12', '999'), result('2026-01', null)], USD)!;
    expect(summary.year).toBe(2026);
    expect(summary.soFar).toBeNull();
    expect(summary.average).toBeNull();
    expect(summary.forecast).toBeNull();
    expect(summary.bars).toHaveLength(12);
  });

  it('leaves a legacy month that cannot be converted out of the sum and the average', () => {
    const summary = savingsSummary(
      [
        result('2026-01', '100'),
        result('2026-02', null, null, { kind: 'legacy', notConvertible: true }),
        result('2026-03', '200'),
      ],
      USD,
    )!;
    expect(s(summary.soFar)).toBe('300');
    expect(s(summary.average)).toBe('150');
    expect(summary.bars[1]!.saved).toBeNull();
  });

  it('is nothing without results', () => {
    expect(savingsSummary([], USD)).toBeNull();
    expect(savingsSummary([result('2026-01', '1')], USD)).not.toBeNull();
  });

  it('keeps every digit in the sum', () => {
    const Hi = Decimal.clone({ precision: 1_000 });
    const big = '1000000000000000000000000000';
    const small = '0.000000000000000000000000001';
    const summary = savingsSummary([result('2026-01', big), result('2026-02', small)], USD)!;
    expect(summary.soFar).not.toBeNull();
    expect(new Hi(summary.soFar!.amount).eq(new Hi(big).plus(small))).toBe(true);
  });
});

describe('savingsSummary properties', () => {
  const saved = fc.option(
    fc
      .integer({ min: -1_000_000_00, max: 1_000_000_00 })
      .map((n) => new Decimal(n).div(100).toString()),
  );
  const months = fc.uniqueArray(fc.integer({ min: 1, max: 12 }), { minLength: 1, maxLength: 12 });

  it("'so far' is the sum of the bars' known values; the flagged bars are the ones counted with rate moves", () => {
    fc.assert(
      fc.property(
        months,
        fc.array(fc.tuple(saved, fc.boolean()), { minLength: 12, maxLength: 12 }),
        (picked, values) => {
          const results = picked.map((m, i) =>
            result(`2026-${String(m).padStart(2, '0')}`, values[i]![0], '1000', {
              includesRevaluation: values[i]![0] !== null && values[i]![1],
            }),
          );
          const summary = savingsSummary(results, USD)!;
          const known = summary.bars.filter((b) => b.saved !== null).map((b) => b.saved!.amount);
          if (known.length === 0) expect(summary.soFar).toBeNull();
          else
            expect(
              summary.soFar!.amount.eq(known.reduce((a, b) => a.plus(b), new Decimal(0))),
            ).toBe(true);
          expect(summary.withRevaluation).toBe(
            summary.bars.filter((b) => b.includesRevaluation).length,
          );
        },
      ),
    );
  });
});
