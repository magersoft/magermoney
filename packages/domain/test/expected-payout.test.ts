import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CurrencyRegistry,
  Decimal,
  Money,
  PAYOUT_EARLY_DAYS,
  addDays,
  expectedPayout,
  firstOfMonth,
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
/** The list the app reads for a day: from the first of the month before. */
const listFrom = (on: string) => firstOfMonth(addDays(firstOfMonth(on), -1));
/** The payout offered to an inflow of that day, as «date amount». */
const offer = (on: string, inflows: Inflow[] = [], over: Partial<IncomeSource> = {}) => {
  const since = listFrom(on);
  const payout = expectedPayout({
    source: source(over),
    inflows: inflows.filter((i) => i.receivedOn >= since),
    since,
    on,
  });
  return payout && `${payout.date} ${payout.amount.toString()}`;
};

describe('expectedPayout', () => {
  it('keeps a marked pay day as a boundary without suggesting it again', () => {
    const marked = { paidThrough: '2026-12-25' };
    expect(offer('2026-12-24', [], marked)).toBeNull();
    expect(offer('2027-01-10', [], marked)).toBe('2027-01-10 819');
  });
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

  it('is nothing while the pay day is further than a few days ahead', () => {
    const fresh = { activeFrom: '2026-12-28' };
    expect(offer('2026-12-28', [], fresh)).toBeNull();
    expect(offer('2027-01-04', [], fresh)).toBeNull();
    expect(offer('2027-01-05', [], fresh)).toBe('2027-01-10 819');
  });

  describe('pay that is recorded', () => {
    it('is not offered again, nor is the next one weeks before its day', () => {
      expect(offer('2026-12-10', [got('2026-12-10')])).toBeNull();
      expect(offer('2026-12-25', [got('2026-12-10'), got('2026-12-25')])).toBeNull();
      expect(offer('2026-12-20', [got('2026-12-10')])).toBe('2026-12-25 819.01');
    });

    it('belongs to the source it came from', () => {
      expect(offer('2026-12-10', [got('2026-12-10', '819', { incomeSourceId: 'rent' })])).toBe(
        '2026-12-10 819',
      );
    });

    it('counts whatever it was: less than planned, more, or in another currency', () => {
      for (const amount of ['1', '700', '5000'])
        expect(offer('2026-12-12', [got('2026-12-10', amount)])).toBeNull();
      expect(
        offer('2026-12-12', [got('2026-12-10', '1', { amount: Money.of('900', USD) })]),
      ).toBeNull();
    });

    it('counts in any order it was written down', () => {
      const both = [got('2026-12-25'), got('2026-12-10')];
      expect(offer('2026-12-26', both)).toBeNull();
      /* The later one first: the earlier is still owed to whoever goes back to its day. */
      expect(offer('2026-12-10', [got('2026-12-25')])).toBe('2026-12-10 819');
    });
  });

  it('does not depend on the order of the list', () => {
    const list = [got('2026-12-25', '819.01'), got('2026-12-25', '50'), got('2026-12-10')];
    expect(offer('2027-01-10', list)).toBe('2027-01-10 819');
    expect(offer('2027-01-10', [...list].reverse())).toBe('2027-01-10 819');
  });

  describe('pay that is late', () => {
    it('is offered until the next one is nearer', () => {
      expect(offer('2026-12-17')).toBe('2026-12-10 819');
      expect(offer('2026-12-21')).toBe('2026-12-25 819.01');
      expect(offer('2026-12-28', [got('2026-12-10')])).toBe('2026-12-25 819.01');
    });

    it('counts for the day it was owed', () => {
      const late = [got('2026-12-16')];
      expect(offer('2026-12-16', late)).toBeNull();
      expect(offer('2026-12-25', late)).toBe('2026-12-25 819.01');
    });

    it('is offered once a month too, where the one before is recorded', () => {
      const monthly = { payDays: [25] };
      const before = [got('2026-11-25', '1638.01')];
      for (const day of ['25', '26', '27', '28', '29', '30', '31'])
        expect(offer(`2026-12-${day}`, before, monthly)).toBe('2026-12-25 1638.01');
      const both = [...before, got('2026-12-28', '1638.01')];
      expect(offer('2026-12-28', both, monthly)).toBeNull();
      expect(offer('2027-01-25', both, monthly)).toBe('2027-01-25 1638.01');
    });

    /* Real counting: a busy runner takes most of the usual five seconds for it. */
    it('is offered every month of the year, on any day of it, late or not', () => {
      const missed: string[] = [];
      for (const days of [[1], [5], [25], [28], [29], [30], [31], [10, 25], [5, 20]])
        for (const late of [0, 2, 6]) {
          const s = source({ payDays: days });
          const year = payoutsBetween(s, '2026-11-01', '2028-03-31');
          const received = year.map((p) => got(addDays(p.date, late), p.amount.amount.toString()));
          year.slice(3).forEach((payout, i) => {
            for (let lag = 0; lag <= 6; lag++) {
              const on = addDays(payout.date, lag);
              const known = received.slice(0, i + 3).filter((r) => r.receivedOn <= on);
              const next = offer(on, known, { payDays: days });
              if (next !== `${payout.date} ${payout.amount.toString()}`)
                missed.push(`${days} +${late}: ${payout.date} +${lag} → ${next}`);
              if (
                offer(on, [...known, got(on, payout.amount.amount.toString())], { payDays: days })
              )
                missed.push(`${days} +${late}: ${payout.date} +${lag} twice`);
            }
          });
        }
      expect(missed).toEqual([]);
    }, 30_000);
  });

  describe('pay that is early', () => {
    it('is offered, and counts for its day', () => {
      expect(offer('2026-12-21', [got('2026-12-10')])).toBe('2026-12-25 819.01');
      const early = [got('2026-12-10'), got('2026-12-21')];
      expect(offer('2026-12-21', early)).toBeNull();
      expect(offer('2026-12-25', early)).toBeNull();
    });

    it('is not offered on its day when it came weeks before', () => {
      const before = [got('2026-12-10'), got('2026-12-25'), got('2026-12-28')];
      for (const day of ['2026-12-28', '2027-01-05', '2027-01-10', '2027-01-12'])
        expect(offer(day, before)).toBeNull();
      /* The one after it is not touched. */
      expect(offer('2027-01-25', before)).toBe('2027-01-25 819.01');
    });

    it('is not offered late when it came early and the list begins after the one before', () => {
      const monthly = { payDays: [25] };
      /* The list of 1 December begins on 1 November: of 25 October it cannot tell. */
      expect(offer('2026-12-01', [got('2026-11-17', '1638.01')], monthly)).toBeNull();
      expect(offer('2026-12-01', [got('2026-11-17', '50')], monthly)).toBe('2026-11-25 1638.01');
      expect(offer('2026-12-01', [got('2026-11-02', '1638.01')], monthly)).toBe(
        '2026-11-25 1638.01',
      );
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
      expect(offer('2026-12-11', parts.slice(0, 1))).toBeNull();
      expect(offer('2026-12-14', parts)).toBeNull();
      expect(offer('2026-12-25', parts)).toBe('2026-12-25 819.01');
    });
  });

  describe('at the end of a month', () => {
    it('is on the last day where the month has no such day', () => {
      const last = { payDays: [31] };
      expect(offer('2027-02-28', [], last)).toBe('2027-02-28 1638.01');
      expect(offer('2027-03-01', [], last)).toBe('2027-02-28 1638.01');
      expect(offer('2027-03-01', [got('2027-02-28', '1638.01')], last)).toBeNull();
      expect(offer('2027-03-01', [got('2027-03-01', '1638.01')], last)).toBeNull();
    });

    it('is not offered from before the list begins', () => {
      /* The last pay of a job that ended; whether it is recorded the list does not say. */
      const over = { payDays: [31], activeTo: '2027-02-15' };
      expect(offer('2027-03-01', [], over)).toBeNull();
      expect(offer('2027-02-20', [], over)).toBe('2027-01-31 1638.01');
    });

    it('is two payouts where two pay days fall on one', () => {
      const both = { payDays: [30, 31] };
      expect(offer('2027-02-28', [], both)).toBe('2027-02-28 819');
      const one = [got('2027-02-28')];
      expect(offer('2027-02-28', one, both)).toBe('2027-02-28 819.01');
      expect(offer('2027-02-28', [...one, got('2027-02-28')], both)).toBeNull();
    });

    it('is told apart from one two days later', () => {
      const close = { payDays: [10, 12] };
      expect(offer('2026-12-10', [], close)).toBe('2026-12-10 819');
      expect(offer('2026-12-12', [got('2026-12-10')], close)).toBe('2026-12-12 819.01');
      /* Both came on the second day. */
      expect(offer('2026-12-12', [got('2026-12-12')], close)).toBe('2026-12-10 819');
      expect(offer('2026-12-12', [got('2026-12-12'), got('2026-12-12')], close)).toBeNull();
    });
  });

  describe('after the schedule has changed', () => {
    it('does not offer again what came on the old days', () => {
      const old = [got('2026-12-10'), got('2026-12-25')];
      expect(offer('2026-12-28', old, { payDays: [5, 20] })).toBeNull();
      expect(offer('2026-12-28', old, { payDays: [15] })).toBeNull();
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

  /* Real counting: a busy runner takes most of the usual five seconds for it. */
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
          const since = listFrom('2026-09-01');
          const first = expectedPayout({ source: s, inflows, since, on });
          fc.pre(first !== null);
          const taken = got(on, first!.amount.toString());
          const again = new Date(Date.parse(on) + later * 86_400_000).toISOString().slice(0, 10);
          const same = payoutsBetween(s, first!.date, first!.date).length;
          fc.pre(same === 1);
          const next = expectedPayout({
            source: s,
            inflows: [...inflows, taken],
            since,
            on: again,
          });
          expect(next?.date).not.toBe(first!.date);
        },
      ),
      { numRuns: 1000 },
    );
  }, 30_000);

  it('offers only what the plan expects, a few days ahead when nothing is behind', () => {
    fc.assert(
      fc.property(day, payDays, (on, days) => {
        const s = source({ payDays: days, activeFrom: on });
        const payout = expectedPayout({ source: s, inflows: [], since: listFrom(on), on });
        const next = nextPayday([s], on)!;
        const near = next <= addDays(on, PAYOUT_EARLY_DAYS);
        expect(payout?.date).toBe(near ? next : undefined);
        if (near) expect(payoutsBetween(s, next, next)).toContainEqual(payout);
      }),
    );
  });
});
