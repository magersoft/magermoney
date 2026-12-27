import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  CurrencyRegistry,
  Decimal,
  Money,
  RateHistory,
  RateTable,
  addDays,
  inflowValue,
  monthResult,
  type ClosedSnapshot,
  type Currency,
  type Inflow,
  type LegacySnapshot,
  type Rate,
  type Snapshot,
  type SnapshotBalance,
} from '../src/index.js';

const reg = CurrencyRegistry.sample();
const c = (code: string) => reg.get(code)._unsafeUnwrap();
/** The oracle adds in its own high-precision clone, not through the code under test. */
const Hi = Decimal.clone({ precision: 1_000 });
const hiSum = (values: Decimal[]) => values.reduce((sum, v) => sum.plus(v), new Hi(0));

const PREV_DAY = '2026-12-11';
const CUR_DAY = '2027-01-12';
const BASES = ['EUR', 'RUB', 'BTC'] as const;
const currency = fc.constantFrom('USD', 'EUR', 'RUB', 'BTC').map(c);
/** Cents, negative too: a credit card holds debt. */
const amount = fc
  .integer({ min: -1_000_000_000, max: 1_000_000_000 })
  .map((n) => new Decimal(n).div(100));
/** 0.000001 … 100 000 USD per unit, so divisions rarely terminate. */
const rateValue = fc
  .integer({ min: 1, max: 100_000_000_000 })
  .map((n) => new Decimal(n).div(1_000_000));
const rate = (base: string, value: Decimal, date: string): Rate => ({
  base,
  quote: 'USD',
  value,
  date,
  source: 'api',
});
const ratesOn = (date: string) =>
  fc.tuple(rateValue, rateValue, rateValue).map((vs) => vs.map((v, i) => rate(BASES[i]!, v, date)));
/** Five Accounts, each in one currency, each present on either side or both. */
const accounts = fc.array(fc.tuple(currency, fc.option(amount), fc.option(amount)), {
  minLength: 5,
  maxLength: 5,
});
const inflowsArb = fc.array(
  fc.tuple(
    currency,
    fc.integer({ min: 1, max: 1_000_000_00 }),
    fc.integer({ min: -3, max: 35 }),
    fc.option(fc.integer({ min: 1, max: 10_000_000 })),
  ),
  { maxLength: 6 },
);

const closed = (
  id: string,
  takenOn: string,
  balances: SnapshotBalance[],
  rates: Rate[],
): ClosedSnapshot => ({
  id,
  month: id === 'prev' ? { year: 2026, month: 11 } : { year: 2026, month: 12 },
  kind: 'closed',
  takenOn,
  balances,
  rates,
  plannedOutgoUsd: new Decimal('1234.56'),
  comment: null,
});

function build(
  accs: [Currency, Decimal | null, Decimal | null][],
  prevRates: Rate[],
  curRates: Rate[],
) {
  const prevBalances: SnapshotBalance[] = [];
  const curBalances: SnapshotBalance[] = [];
  accs.forEach(([cur, before, after], i) => {
    if (before) prevBalances.push({ accountId: `a${i}`, amount: Money.of(before, cur) });
    if (after) curBalances.push({ accountId: `a${i}`, amount: Money.of(after, cur) });
  });
  return {
    previous: closed('prev', PREV_DAY, prevBalances, prevRates),
    current: closed('cur', CUR_DAY, curBalances, curRates),
  };
}

const capitalOf = (s: ClosedSnapshot, display: Currency) => {
  const table = new RateTable(s.takenOn, s.rates, reg);
  return hiSum(s.balances.map((b) => table.convert(b.amount, display.code)._unsafeUnwrap().amount));
};

describe('month result properties', () => {
  it('Saved + Revaluation is the capital change, and Outflows are Inflows − Saved, to the last digit', () => {
    fc.assert(
      fc.property(
        accounts,
        ratesOn(PREV_DAY),
        ratesOn(CUR_DAY),
        ratesOn('2026-12-01'),
        inflowsArb,
        currency,
        (accs, prevRates, curRates, dayRates, raw, display) => {
          const { previous, current } = build(accs, prevRates, curRates);
          const history = new RateHistory(dayRates, reg);
          const inflows: Inflow[] = raw.map(([cur, cents, offset, realised], i) => ({
            id: `i${i}`,
            incomeSourceId: 's',
            amount: Money.of(new Decimal(cents).div(100), cur),
            receivedOn: addDays(PREV_DAY, offset),
            realisedRateToUsd: realised === null ? null : new Decimal(realised).div(10_000),
            accountId: null,
            creditedAmount: null,
            note: null,
          }));
          const r = monthResult({ previous, current, inflows, history, display, registry: reg });

          const change = capitalOf(current, display).minus(capitalOf(previous, display));
          expect(new Hi(r.saved!.amount).plus(r.revaluation!.amount).eq(change)).toBe(true);

          const inWindow = inflows.filter(
            (f) => f.receivedOn > PREV_DAY && f.receivedOn <= CUR_DAY,
          );
          const received = hiSum(
            inWindow.map((f) => inflowValue(f, history, display)._unsafeUnwrap().amount),
          );
          expect(new Hi(r.inflows!.amount).eq(received)).toBe(true);
          expect(new Hi(r.outflows!.amount).eq(received.minus(r.saved!.amount))).toBe(true);
          expect(r.unconvertible).toEqual({ accounts: [], inflows: [], plan: false });
        },
      ),
    );
  });

  it('no figure of a month depends on whether the dollar is on the list', () => {
    const noDollars = new CurrencyRegistry(reg.all().filter((x) => x.code !== 'USD'));
    fc.assert(
      fc.property(
        accounts,
        ratesOn(PREV_DAY),
        ratesOn(CUR_DAY),
        fc.constantFrom('EUR', 'RUB', 'BTC').map(c),
        (accs, prevRates, curRates, display) => {
          const pair = build(accs, prevRates, curRates);
          const seen = (registry: CurrencyRegistry) =>
            monthResult({
              ...pair,
              inflows: [],
              history: new RateHistory([], registry),
              display,
              registry,
            });
          expect(seen(noDollars).plannedOutgo).not.toBeNull();
          expect(seen(noDollars)).toEqual(seen(reg));
        },
      ),
    );
  });

  it('the same rates on both sides leave no Revaluation; the same balances leave no Saved', () => {
    fc.assert(
      fc.property(
        accounts,
        ratesOn(PREV_DAY),
        ratesOn(CUR_DAY),
        currency,
        (accs, prevRates, curRates, display) => {
          const history = new RateHistory([], reg);
          const sameRates = prevRates.map((p) => rate(p.base, p.value, CUR_DAY));
          const a = build(accs, prevRates, sameRates);
          const r1 = monthResult({ ...a, inflows: [], history, display, registry: reg });
          expect(r1.revaluation!.isZero()).toBe(true);

          const unchanged = accs.map(
            ([cur, before]) => [cur, before, before] as [Currency, Decimal | null, Decimal | null],
          );
          const b = build(unchanged, prevRates, curRates);
          const r2 = monthResult({ ...b, inflows: [], history, display, registry: reg });
          expect(r2.saved!.isZero()).toBe(true);
        },
      ),
    );
  });

  it('a month is flagged as including rate moves exactly when it has Saved but no Revaluation', () => {
    const legacy = (id: string, usd: Decimal): LegacySnapshot => ({
      id,
      month: id === 'prev' ? { year: 2026, month: 11 } : { year: 2026, month: 12 },
      kind: 'legacy',
      takenOn: id === 'prev' ? PREV_DAY : null,
      totals: [
        Money.of(usd, c('USD')),
        Money.of(usd.div(2), c('EUR')),
        Money.of(usd.times(90), c('RUB')),
      ],
      comment: null,
    });
    fc.assert(
      fc.property(
        fc.constantFrom('none', 'legacy', 'closed'),
        fc.constantFrom('legacy', 'closed'),
        accounts,
        ratesOn(PREV_DAY),
        ratesOn(CUR_DAY),
        amount,
        amount,
        fc.constantFrom('USD', 'EUR', 'RUB', 'BTC', 'KZT').map(c),
        (prevKind, curKind, accs, prevRates, curRates, prevTotal, curTotal, display) => {
          const pair = build(accs, prevRates, curRates);
          const previous: Snapshot | null =
            prevKind === 'none'
              ? null
              : prevKind === 'legacy'
                ? legacy('prev', prevTotal)
                : pair.previous;
          const current: Snapshot = curKind === 'legacy' ? legacy('cur', curTotal) : pair.current;
          const r = monthResult({
            previous,
            current,
            inflows: [],
            history: new RateHistory([], reg),
            display,
            registry: reg,
          });
          expect(r.includesRevaluation).toBe(r.revaluation === null && r.saved !== null);
          if (r.saved === null) expect(r.outflows).toBeNull();
        },
      ),
    );
  });
});
