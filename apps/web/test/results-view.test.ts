import { describe, expect, it } from 'vitest';
import { Money, monthKey, parseMonthKey, type Currency } from '@magermoney/domain';
import type { SavedMonth } from '../src/modules/snapshots/index.js';
import { resultsView } from '../src/modules/savings/application/results-view.js';
import { barOn, savedScale } from '../src/modules/savings/application/saved-scale.js';

const USD: Currency = { code: 'USD', kind: 'fiat', scale: 2 };
const usd = (amount: string) => Money.of(amount, USD);

/** `saved` in dollars; null for a month without one. */
const month = (
  key: string,
  saved: string | null,
  capital: string | null = '1000',
  over: Partial<SavedMonth> = {},
): SavedMonth => ({
  month: parseMonthKey(key)!,
  kind: 'closed',
  saved: saved === null ? null : usd(saved),
  capital: capital === null ? null : usd(capital),
  revaluation: null,
  includesRevaluation: false,
  comment: null,
  unpriced: [],
  ...over,
});
const view = (months: SavedMonth[], asked: string | null = null) =>
  resultsView(months, USD, asked === null ? null : parseMonthKey(asked))!;
const keyOf = (v: ReturnType<typeof view>) => monthKey(v.month.month);

describe('the month and the year Итоги are about', () => {
  const months = [
    month('2024-11', null),
    month('2024-12', '10'),
    month('2025-03', '20'),
    month('2026-01', '30'),
    month('2026-02', '40'),
  ];

  it('is the latest month until another is asked for', () => {
    expect(keyOf(view(months))).toBe('2026-02');
    expect(view(months).year).toBe(2026);
    expect(keyOf(view(months, '2024-12'))).toBe('2024-12');
    expect(view(months, '2024-12').rows.map((r) => r.month.month)).toEqual([12, 11]);
  });

  it('is the latest of the year when the one asked for is not on record', () => {
    expect(keyOf(view(months, '2025-08'))).toBe('2025-03');
    expect(keyOf(view(months, '1999-01'))).toBe('2026-02');
  });

  it('has nothing to say without a month', () => {
    expect(resultsView([], USD, null)).toBeNull();
  });

  it('names every year with its sum, the newest first', () => {
    const { years } = view(months);
    expect(years.map((y) => [y.year, y.total?.toString() ?? null])).toEqual([
      [2026, '70'],
      [2025, '20'],
      [2024, '10'],
    ]);
  });
});

describe('the end of the year', () => {
  it('is an estimate while the year goes on', () => {
    const { end } = view([month('2026-10', null, '900'), month('2026-11', '100', '1000')]);
    expect(end).toMatchObject({ kind: 'estimate' });
    expect(end.kind === 'estimate' && end.amount.toString()).toBe('1100');
  });

  it('is what there was once December is on record', () => {
    const { end } = view([month('2026-11', null), month('2026-12', '100', '1100')]);
    expect(end).toMatchObject({ kind: 'actual', month: { year: 2026, month: 12 } });
  });

  it('is the last month on record of a year that is over, and never an estimate of the past', () => {
    const { end } = view(
      [month('2025-09', null), month('2025-10', '50', '700'), month('2026-01', '5', '705')],
      '2025-10',
    );
    expect(end).toMatchObject({ kind: 'actual', month: { year: 2025, month: 10 } });
    expect(end.kind === 'actual' && end.amount.toString()).toBe('700');
  });

  it('says why there is none: one month is not enough, or the currency was not on record', () => {
    expect(view([month('2026-11', null)]).end).toEqual({ kind: 'none', why: 'first' });
    expect(view([month('2026-10', '5'), month('2026-11', null, null)]).end).toEqual({
      kind: 'none',
      why: 'currency',
    });
  });
});

describe('the best month', () => {
  const best = (...saved: (string | null)[]) =>
    view([month('2025-12', null), ...saved.map((s, i) => month(`2026-0${i + 1}`, s))])
      .rows.filter((r) => r.best)
      .map((r) => r.month.month);

  it('is the one that put the most aside', () => {
    expect(best('10', '30', '-90', '20')).toEqual([2]);
  });
  it('is none where nothing was put aside, or where there is nothing to be better than', () => {
    expect(best('-10', '-30')).toEqual([]);
    expect(best('0', '-30', '0')).toEqual([]);
    expect(best('10')).toEqual([]);
    expect(best('10', null)).toEqual([]);
  });
  it('is none of two that read the same: neither is the most', () => {
    expect(best('30', '10', '30.00')).toEqual([]);
    expect(best('30.001', '10', '30')).toEqual([]);
    expect(best('30', '10', '10')).toEqual([1]);
  });
});

describe('the scale of what was put aside', () => {
  it('is one for all the years, with room below zero only if some month went there', () => {
    expect(savedScale([100, 580, 230], [100])).toEqual({ up: 600, down: 0 });
    expect(savedScale([100, 580, -230], [100])).toEqual({ up: 600, down: 250 });
    expect(savedScale([-10, -58], [-10])).toEqual({ up: 0, down: 60 });
    expect(savedScale([0, 0], [0])).toEqual({ up: 0, down: 0 });
    expect(savedScale([], [])).toEqual({ up: 0, down: 0 });
  });

  it('lets one flat bought in May out of the way of the other years, and shows it whole in its own', () => {
    const all = [100, 200, 150, 120, -90000];
    expect(savedScale(all, [100, 200])).toEqual({ up: 200, down: 0 });
    expect(savedScale(all, [120, -90000])).toEqual({ up: 200, down: 90000 });
  });

  it('puts a bar on it from the zero, and nothing for a zero', () => {
    const scale = { up: 600, down: 200 };
    expect(barOn(scale, 300)).toEqual({ zero: 0.25, size: 0.375, below: false });
    expect(barOn(scale, -100)).toEqual({ zero: 0.25, size: 0.125, below: true });
    expect(barOn(scale, 0)).toEqual({ zero: 0.25, size: 0, below: false });
    expect(barOn({ up: 0, down: 0 }, 0)).toEqual({ zero: 0, size: 0, below: false });
  });
});
