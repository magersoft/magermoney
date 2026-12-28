import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CurrencyRegistry,
  Decimal,
  Money,
  expectedPayout,
  nextPayday,
  payoutsBetween,
  type IncomeSource,
  type Inflow,
} from '../src/index.js';

const reg = CurrencyRegistry.sample();
const EUR = reg.get('EUR')._unsafeUnwrap();
const USD = reg.get('USD')._unsafeUnwrap();

/** 1 638.01 a month in two parts: 819.00 on the 10th and 819.01 on the 25th. */
const source = (over: Partial<IncomeSource> = {}): IncomeSource => ({
  id: 'job',
  name: 'Job',
  grossAmount: Money.of('1638.01', EUR),
  taxRate: new Decimal('0'),
  commissionRate: new Decimal('0'),
  payDays: [10, 25],
  isPrimary: true,
  defaultAccountId: null,
  activeFrom: '2025-01-01',
  activeTo: null,
  ...over,
});
let seq = 0;
const got = (receivedOn: string, amount = '819', over: Partial<Inflow> = {}): Inflow => ({
  id: `i${++seq}`,
  incomeSourceId: 'job',
  amount: Money.of(amount, EUR),
  receivedOn,
  realisedRateToUsd: null,
  accountId: null,
  creditedAmount: null,
  note: null,
  ...over,
});
/** The payout offered to an inflow of that day, as «date amount». */
const offer = (on: string, inflows: Inflow[] = [], over: Partial<IncomeSource> = {}) => {
  const payout = expectedPayout({ source: source(over), inflows, on });
  return payout && `${payout.date} ${payout.amount.toString()}`;
};

describe('expectedPayout', () => {
  it('is the payout of the plan, rounded as the plan rounds it', () => {
    expect(offer('2026-12-10')).toBe('2026-12-10 819');
    expect(offer('2026-12-25')).toBe('2026-12-25 819.01');
    const taxed = { taxRate: new Decimal('0.13'), commissionRate: new Decimal('0.015') };
    const [planned] = payoutsBetween(source(taxed), '2026-12-10', '2026-12-10');
    expect(offer('2026-12-10', [], taxed)).toBe(`2026-12-10 ${planned!.amount.toString()}`);
  });

  it('is nothing for a source without pay days, or one that brings nothing', () => {
    expect(offer('2026-12-10', [], { payDays: [] })).toBeNull();
    expect(offer('2026-12-10', [], { grossAmount: Money.zero(EUR) })).toBeNull();
  });

  it('is nothing outside the time the source pays', () => {
    expect(offer('2026-12-10', [], { activeFrom: '2027-06-01' })).toBeNull();
    expect(offer('2026-12-10', [], { activeTo: '2026-06-01' })).toBeNull();
  });

  it('is the next one for a source that has not paid yet, however far it is', () => {
    expect(offer('2026-12-28', [], { activeFrom: '2026-12-28' })).toBe('2027-01-10 819');
  });

  describe('pay that is recorded', () => {
    it('is not offered again: the next one is', () => {
      expect(offer('2026-12-10', [got('2026-12-10')])).toBe('2026-12-25 819.01');
      expect(offer('2026-12-25', [got('2026-12-10'), got('2026-12-25')])).toBe('2027-01-10 819');
    });

    it('belongs to the source it came from', () => {
      expect(offer('2026-12-10', [got('2026-12-10', '819', { incomeSourceId: 'rent' })])).toBe(
        '2026-12-10 819',
      );
    });

    it('counts whatever it was: less than planned, more, or in another currency', () => {
      for (const amount of ['1', '700', '5000'])
        expect(offer('2026-12-12', [got('2026-12-10', amount)])).toBe('2026-12-25 819.01');
      expect(offer('2026-12-12', [got('2026-12-10', '1', { amount: Money.of('900', USD) })])).toBe(
        '2026-12-25 819.01',
      );
    });

    it('counts in any order it was written down', () => {
      const both = [got('2026-12-25'), got('2026-12-10')];
      expect(offer('2026-12-26', both)).toBe('2027-01-10 819');
      /* The later one first: the earlier is still owed to whoever goes back to its day. */
      expect(offer('2026-12-10', [got('2026-12-25')])).toBe('2026-12-10 819');
    });
  });

  it('does not depend on the order of the list', () => {
    const list = [got('2026-12-25', '819.01'), got('2026-12-25', '50'), got('2026-12-10')];
    const there = offer('2027-01-10', list);
    expect(offer('2027-01-10', [...list].reverse())).toBe(there);
  });

  describe('pay that is late', () => {
    it('is offered until the next one is nearer', () => {
      expect(offer('2026-12-17')).toBe('2026-12-10 819');
      expect(offer('2026-12-21')).toBe('2026-12-25 819.01');
      expect(offer('2026-12-28', [got('2026-12-10')])).toBe('2026-12-25 819.01');
    });

    it('counts for the day it was owed', () => {
      const late = [got('2026-12-16')];
      expect(offer('2026-12-16', late)).toBe('2026-12-25 819.01');
      expect(offer('2026-12-25', late)).toBe('2026-12-25 819.01');
    });
  });

  describe('pay that is early', () => {
    it('is offered, and counts for its day', () => {
      expect(offer('2026-12-21', [got('2026-12-10')])).toBe('2026-12-25 819.01');
      const early = [got('2026-12-10'), got('2026-12-21')];
      expect(offer('2026-12-21', early)).toBe('2027-01-10 819');
      expect(offer('2026-12-25', early)).toBe('2027-01-10 819');
    });

    it('is not offered on its day when it came weeks before', () => {
      const before = [got('2026-12-10'), got('2026-12-25'), got('2026-12-28')];
      for (const day of ['2026-12-28', '2027-01-05', '2027-01-10', '2027-01-12'])
        expect(offer(day, before)).toBeNull();
      /* The one after it is not touched. */
      expect(offer('2027-01-25', before)).toBe('2027-01-25 819.01');
    });

    it('is not mistaken for by something small that came in between', () => {
      const gift = [got('2026-12-10'), got('2026-12-25', '819.01'), got('2026-12-28', '50')];
      expect(offer('2027-01-10', gift)).toBe('2027-01-10 819');
      const abroad = got('2026-12-28', '1', { amount: Money.of('9000', USD) });
      expect(offer('2027-01-10', [got('2026-12-25'), abroad])).toBe('2027-01-10 819');
    });
  });

  describe('pay that comes in parts', () => {
    it('is recorded with its first part, and the rest is part of it', () => {
      const parts = [got('2026-12-10', '300'), got('2026-12-14', '519')];
      expect(offer('2026-12-11', parts.slice(0, 1))).toBe('2026-12-25 819.01');
      expect(offer('2026-12-14', parts)).toBe('2026-12-25 819.01');
      expect(offer('2026-12-25', parts)).toBe('2026-12-25 819.01');
    });
  });

  describe('at the end of a month', () => {
    it('is on the last day where the month has no such day', () => {
      const last = { payDays: [31] };
      expect(offer('2027-02-28', [], last)).toBe('2027-02-28 1638.01');
      expect(offer('2027-03-01', [], last)).toBe('2027-02-28 1638.01');
      expect(offer('2027-03-01', [got('2027-02-28', '1638.01')], last)).toBe('2027-03-31 1638.01');
      expect(offer('2027-03-01', [got('2027-03-01', '1638.01')], last)).toBe('2027-03-31 1638.01');
    });

    it('is two payouts where two pay days fall on one', () => {
      const both = { payDays: [30, 31] };
      expect(offer('2027-02-28', [], both)).toBe('2027-02-28 819');
      const one = [got('2027-02-28')];
      expect(offer('2027-02-28', one, both)).toBe('2027-02-28 819.01');
      expect(offer('2027-02-28', [...one, got('2027-02-28')], both)).toBe('2027-03-30 819');
    });

    it('is told apart from one two days later', () => {
      const close = { payDays: [10, 12] };
      expect(offer('2026-12-10', [], close)).toBe('2026-12-10 819');
      expect(offer('2026-12-12', [got('2026-12-10')], close)).toBe('2026-12-12 819.01');
      /* Both came on the second day. */
      expect(offer('2026-12-12', [got('2026-12-12')], close)).toBe('2026-12-10 819');
      expect(offer('2026-12-12', [got('2026-12-12'), got('2026-12-12')], close)).toBe(
        '2027-01-10 819',
      );
    });
  });

  describe('after the schedule has changed', () => {
    it('does not offer again what came on the old days', () => {
      const old = [got('2026-12-10'), got('2026-12-25')];
      expect(offer('2026-12-28', old, { payDays: [5, 20] })).toBe('2027-01-05 819');
      expect(offer('2026-12-28', old, { payDays: [15] })).toBe('2027-01-15 1638.01');
    });

    it('goes by the new days and the new pay', () => {
      const raised = { payDays: [28], grossAmount: Money.of('2000', EUR) };
      expect(offer('2026-12-28', [got('2026-12-10', '1638.01')], raised)).toBe('2026-12-28 2000');
    });
  });

  const day = fc
    .integer({ min: 0, max: 200 })
    .map((n) => new Date(Date.UTC(2026, 8, 1 + n)).toISOString().slice(0, 10));
  const payDays = fc.uniqueArray(fc.integer({ min: 1, max: 31 }), { minLength: 1, maxLength: 4 });

  it('never offers a payout twice: one accepted on its day is not offered again near it', () => {
    fc.assert(
      fc.property(
        day,
        payDays,
        fc.array(day, { maxLength: 6 }),
        fc.integer({ min: 0, max: 5 }),
        (on, days, before, later) => {
          const s = source({ payDays: days });
          /* Written down as it came: nothing is dated after the new one. */
          const inflows = before.filter((d) => d <= on).map((d) => got(d));
          const first = expectedPayout({ source: s, inflows, on });
          fc.pre(first !== null);
          const taken = got(on, first!.amount.toString());
          const again = new Date(Date.parse(on) + later * 86_400_000).toISOString().slice(0, 10);
          const same = payoutsBetween(s, first!.date, first!.date).length;
          fc.pre(same === 1);
          const next = expectedPayout({ source: s, inflows: [...inflows, taken], on: again });
          expect(next?.date).not.toBe(first!.date);
        },
      ),
      { numRuns: 1000 },
    );
  });

  it('offers only what the plan expects, and the next pay day when nothing is behind', () => {
    fc.assert(
      fc.property(day, payDays, (on, days) => {
        const s = source({ payDays: days, activeFrom: on });
        const payout = expectedPayout({ source: s, inflows: [], on });
        expect(payout?.date).toBe(nextPayday([s], on));
        expect(payoutsBetween(s, payout!.date, payout!.date)).toContainEqual(payout);
      }),
    );
  });
});
