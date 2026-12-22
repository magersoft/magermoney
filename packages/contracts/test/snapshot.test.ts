import { describe, expect, it } from 'vitest';
import {
  CloseMonthInputSchema,
  MonthKeySchema,
  RetakeInputSchema,
  SnapshotDtoSchema,
} from '../src/index.js';

const closed = {
  id: '8a6d3c1e-5b7a-4c2d-9e6f-1a2b3c4d5e6f',
  month: '2026-11',
  kind: 'closed',
  takenOn: '2026-12-12',
  plannedOutgoUsd: '225.50',
  comment: null,
  balances: [
    { accountId: '0f8d3c1e-5b7a-4c2d-9e6f-1a2b3c4d5e6f', amount: '-20.10', currency: 'RUB' },
  ],
  rates: [{ base: 'EUR', valueInUsd: '1.25' }],
  totals: [],
};

describe('MonthKeySchema', () => {
  it('takes a month as YYYY-MM and nothing else', () => {
    expect(MonthKeySchema.safeParse('2026-11').success).toBe(true);
    for (const bad of ['2026-13', '2026-00', '2026-1', '2026-11-01', 'ноябрь'])
      expect(MonthKeySchema.safeParse(bad).success, bad).toBe(false);
  });
});

describe('CloseMonthInputSchema', () => {
  it('takes the month alone, or with a comment', () => {
    expect(CloseMonthInputSchema.parse({ month: '2026-11' })).toEqual({ month: '2026-11' });
    expect(CloseMonthInputSchema.parse({ month: '2026-11', comment: '  Отпуск ' })).toEqual({
      month: '2026-11',
      comment: 'Отпуск',
    });
    expect(CloseMonthInputSchema.parse({ month: '2026-11', comment: null }).comment).toBeNull();
  });

  it('refuses a month that does not exist and a comment over 500 characters', () => {
    expect(CloseMonthInputSchema.safeParse({ month: '2026-13' }).success).toBe(false);
    expect(
      CloseMonthInputSchema.safeParse({ month: '2026-11', comment: 'я'.repeat(501) }).success,
    ).toBe(false);
    expect(
      CloseMonthInputSchema.safeParse({ month: '2026-11', comment: 'я'.repeat(500) }).success,
    ).toBe(true);
  });
});

describe('RetakeInputSchema', () => {
  it('requires a comment with something in it', () => {
    expect(RetakeInputSchema.parse({ comment: ' Забыл про вклад ' })).toEqual({
      comment: 'Забыл про вклад',
    });
    for (const comment of ['', '   ', 'я'.repeat(501)])
      expect(RetakeInputSchema.safeParse({ comment }).success, `"${comment}"`).toBe(false);
    expect(RetakeInputSchema.safeParse({}).success).toBe(false);
  });
});

describe('SnapshotDtoSchema', () => {
  it('reads a closed month with its balances and rates', () => {
    expect(SnapshotDtoSchema.parse(closed)).toEqual(closed);
  });

  it('reads a legacy month that holds only its totals', () => {
    const legacy = {
      ...closed,
      kind: 'legacy',
      takenOn: null,
      plannedOutgoUsd: null,
      comment: 'Из таблицы',
      balances: [],
      rates: [],
      totals: [{ currency: 'USD', amount: '1000' }],
    };
    expect(SnapshotDtoSchema.parse(legacy)).toEqual(legacy);
  });

  it('refuses a rate that is not positive and a month that does not exist', () => {
    expect(
      SnapshotDtoSchema.safeParse({ ...closed, rates: [{ base: 'EUR', valueInUsd: '0' }] }).success,
    ).toBe(false);
    expect(SnapshotDtoSchema.safeParse({ ...closed, month: '2026-13' }).success).toBe(false);
  });
});
