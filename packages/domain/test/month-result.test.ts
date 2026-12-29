import { describe, expect, it } from 'vitest';
import {
  CurrencyRegistry,
  Decimal,
  Money,
  RateHistory,
  closedMonthOf,
  monthResult,
  monthResults,
  parseMonthKey,
  type ClosedSnapshot,
  type Inflow,
  type LegacySnapshot,
  type Rate,
  type Snapshot,
  type SnapshotBalance,
  type YearMonth,
} from '../src/index.js';

const reg = CurrencyRegistry.sample();
const c = (code: string) => reg.get(code)._unsafeUnwrap();
const USD = c('USD');
const ym = (key: string): YearMonth => parseMonthKey(key)!;
const rate = (base: string, value: string, date: string): Rate => ({
  base,
  quote: 'USD',
  value: new Decimal(value),
  date,
  source: 'api',
});
const bal = (accountId: string, amount: string, code: string): SnapshotBalance => ({
  accountId,
  amount: Money.of(amount, c(code)),
});

const PREV_DAY = '2026-12-11';
const CUR_DAY = '2027-01-12';
/** November, closed on 11 December. EUR 1.25, RUB 0.0125. */
const november = (over: Partial<ClosedSnapshot> = {}): ClosedSnapshot => ({
  id: 'nov',
  month: ym('2026-11'),
  kind: 'closed',
  takenOn: PREV_DAY,
  balances: [bal('usd', '1000', 'USD'), bal('eur', '500', 'EUR'), bal('rub', '90000', 'RUB')],
  rates: [rate('EUR', '1.25', PREV_DAY), rate('RUB', '0.0125', PREV_DAY)],
  plannedOutgoUsd: new Decimal('1900'),
  comment: null,
  ...over,
});
/** December, closed on 12 January. EUR 1.30, RUB 0.0120. */
const december = (over: Partial<ClosedSnapshot> = {}): ClosedSnapshot => ({
  id: 'dec',
  month: ym('2026-12'),
  kind: 'closed',
  takenOn: CUR_DAY,
  balances: [bal('usd', '1100', 'USD'), bal('eur', '450', 'EUR'), bal('rub', '100000', 'RUB')],
  rates: [rate('EUR', '1.30', CUR_DAY), rate('RUB', '0.0120', CUR_DAY)],
  plannedOutgoUsd: new Decimal('2000'),
  comment: 'new year',
  ...over,
});
const legacy = (over: Partial<LegacySnapshot> = {}): LegacySnapshot => ({
  id: 'leg',
  month: ym('2026-11'),
  kind: 'legacy',
  takenOn: PREV_DAY,
  totals: [Money.of('2500', USD), Money.of('2000', c('EUR')), Money.of('200000', c('RUB'))],
  comment: 'from the sheet',
  ...over,
});
const inflow = (id: string, amount: string, code: string, receivedOn: string): Inflow => ({
  id,
  incomeSourceId: 'salary',
  amount: Money.of(amount, c(code)),
  receivedOn,
  realisedRateToUsd: null,
  accountId: null,
  creditedAmount: null,
  note: null,
});
/** Rates on the receipt days differ from both Snapshots' frozen rates. */
const history = new RateHistory(
  [
    rate('EUR', '1.28', '2026-12-20'),
    rate('RUB', '0.0122', '2026-12-20'),
    rate('RUB', '0.0119', '2027-01-03'),
  ],
  reg,
);
/** 50 000 RUB at 0.0122 = 610 USD, plus 300 USD on the close day: 910 USD. Two more fall outside the window. */
const inflows = [
  inflow('rub-dec', '50000', 'RUB', '2026-12-25'),
  inflow('usd-close-day', '300', 'USD', CUR_DAY),
  inflow('usd-prev-close-day', '1000', 'USD', PREV_DAY),
  inflow('usd-after', '1000', 'USD', '2027-01-13'),
];
const run = (
  previous: Snapshot | null,
  current: Snapshot,
  display = USD,
  list: readonly Inflow[] = inflows,
) => monthResult({ previous, current, inflows: list, history, display, registry: reg });
const s = (m: Money | null) => m?.toString() ?? null;

describe('an Inflow of the day of a close', () => {
  const closedAt = { nov: `${PREV_DAY}T09:00:00.000Z`, dec: `${CUR_DAY}T09:00:00.000Z` };
  const at = (day: string, hour: string) => `${day}T${hour}:00:00.000Z`;
  const pay = (day: string, hour: string, accountId: string | null = null): Inflow => ({
    ...inflow('pay', '1000', 'USD', day),
    accountId,
    createdAt: at(day, hour),
  });
  const of = (list: Inflow[]) =>
    s(
      run(november({ takenAt: closedAt.nov }), december({ takenAt: closedAt.dec }), USD, list)
        .inflows,
    );

  it('belongs to the month it was written down in: before the close or after it', () => {
    expect(of([pay(PREV_DAY, '08')])).toBe('0');
    expect(of([pay(PREV_DAY, '18')])).toBe('1000');
    expect(of([pay(CUR_DAY, '08')])).toBe('1000');
    expect(of([pay(CUR_DAY, '18')])).toBe('0');
  });

  it('credited after the close moved the balance then, whatever day it is dated', () => {
    const late = { ...pay('2026-12-09', '08', 'usd'), createdAt: at(PREV_DAY, '18') };
    expect(of([late])).toBe('1000');
  });

  it('counts for the month being closed while no order is known', () => {
    const list = [{ ...pay(CUR_DAY, '08'), createdAt: undefined }, pay(PREV_DAY, '18')];
    expect(s(run(november(), december(), USD, list).inflows)).toBe('1000');
  });
});

describe('the closed month an Inflow goes into', () => {
  const nov = november({ takenAt: `${PREV_DAY}T09:00:00.000Z` });
  const dec = december({ takenAt: `${CUR_DAY}T09:00:00.000Z` });
  const on = (receivedOn: string, createdAt: string, accountId: string | null = null) => ({
    receivedOn,
    accountId,
    createdAt,
  });

  it('is the one whose result counts it from then on', () => {
    expect(closedMonthOf([nov, dec], on(CUR_DAY, `${CUR_DAY}T08:00:00.000Z`))).toEqual(dec.month);
    expect(closedMonthOf([dec, nov], on('2026-12-20', '2027-02-01T00:00:00.000Z'))).toEqual(
      dec.month,
    );
  });

  it('is none for one that came after the last close', () => {
    expect(closedMonthOf([nov, dec], on(CUR_DAY, `${CUR_DAY}T18:00:00.000Z`))).toBeNull();
    expect(closedMonthOf([nov, dec], on('2027-01-20', '2027-01-20T08:00:00.000Z'))).toBeNull();
    expect(closedMonthOf([], on(CUR_DAY, `${CUR_DAY}T08:00:00.000Z`))).toBeNull();
  });

  it('is none for one that moves a balance now, and for a month that counts no Inflows', () => {
    const late = '2027-01-20T08:00:00.000Z';
    expect(closedMonthOf([nov, dec], on('2026-12-20', late, 'usd'))).toBeNull();
    /* The first month has nothing before it, and the sheet's has only totals. */
    expect(closedMonthOf([nov, dec], on('2026-12-01', late))).toBeNull();
    expect(closedMonthOf([legacy(), dec], on('2026-12-01', late))).toBeNull();
    expect(closedMonthOf([legacy(), dec], on('2026-12-20', late))).toEqual(dec.month);
  });
});

describe('monthResult, closed → closed', () => {
  it('with rates unchanged, Revaluation is zero and Saved is the whole capital change', () => {
    const r = run(
      november(),
      december({ rates: [rate('EUR', '1.25', CUR_DAY), rate('RUB', '0.0125', CUR_DAY)] }),
    );
    // 2750 → 1100 + 562.5 + 1250 = 2912.5
    expect(s(r.revaluation)).toBe('0');
    expect(s(r.saved)).toBe('162.5');
    expect(s(r.capital)).toBe('2912.5');
  });

  it('with balances unchanged and the euro up, Saved is zero and Revaluation is the whole change', () => {
    const r = run(november(), december({ balances: november().balances }));
    // 500 EUR × (1.30 − 1.25) + 90 000 RUB × (0.0120 − 0.0125) = 25 − 45
    expect(s(r.saved)).toBe('0');
    expect(s(r.revaluation)).toBe('-20');
  });

  it('values Saved at the closing rates and Revaluation on the old balances', () => {
    const r = run(november(), december());
    // Saved: 100 + (−50 × 1.30) + 10 000 × 0.0120 = 100 − 65 + 120
    expect(s(r.saved)).toBe('155');
    // Revaluation: 500 × 0.05 + 90 000 × (−0.0005) = 25 − 45
    expect(s(r.revaluation)).toBe('-20');
    // capital 2750 → 2885: the two lines add up to the change exactly
    expect(s(r.capital)).toBe('2885');
    expect(r.saved!.amount.plus(r.revaluation!.amount).eq(135)).toBe(true);
    expect(r.includesRevaluation).toBe(false);
    expect(r.notConvertible).toBe(false);
  });

  it("counts the window's Inflows at their own days' rates and sets Outflows against them", () => {
    const r = run(november(), december());
    expect(r.window).toEqual({ from: '2026-12-12', to: CUR_DAY });
    expect(s(r.inflows)).toBe('910');
    expect(s(r.outflows)).toBe('755');
    expect(r.unconvertible.inflows).toEqual([]);
  });

  it('converts the frozen plan at the closing rates', () => {
    expect(s(run(november(), december()).plannedOutgo)).toBe('2000');
    // 1 EUR = 1.30 USD, so 2000 USD = 1538.4615… EUR
    expect(run(november(), december(), c('EUR')).plannedOutgo!.round().toString()).toBe('1538.46');
    expect(run(november(), december({ plannedOutgoUsd: null })).plannedOutgo).toBeNull();
  });

  it('shows the frozen plan to a person whose list has no dollar', () => {
    const euros = [bal('eur', '450', 'EUR')];
    const months = {
      previous: november({ balances: euros }),
      current: december({ balances: euros, plannedOutgoUsd: new Decimal('1300') }),
      inflows: [],
      display: c('EUR'),
    };
    const seen = (registry: CurrencyRegistry) =>
      monthResult({ ...months, history: new RateHistory([], registry), registry });
    const own = seen(new CurrencyRegistry([c('EUR'), c('RUB')]));
    // 1300 USD at 1 EUR = 1.30 USD.
    expect(s(own.plannedOutgo)).toBe('1000');
    expect(own.unconvertible.plan).toBe(false);
    expect(own).toEqual(seen(reg));
  });

  it('tells a month without a plan from a plan the frozen rates cannot show', () => {
    const none = run(november(), december({ plannedOutgoUsd: null }), c('EUR'));
    expect([none.plannedOutgo, none.unconvertible.plan]).toEqual([null, false]);
    const unpriced = run(november(), december(), c('KZT'));
    expect([unpriced.plannedOutgo, unpriced.unconvertible.plan]).toEqual([null, true]);
    /* Nothing planned adds up to nothing: that is a plan, and it is zero. */
    const zero = run(november(), december({ plannedOutgoUsd: new Decimal(0) }), c('EUR'));
    expect([s(zero.plannedOutgo), zero.unconvertible.plan]).toEqual(['0', false]);
  });

  it('counts an Account opened during the month as Saved', () => {
    const r = run(
      november(),
      december({ balances: [...december().balances, bal('new', '300', 'USD')] }),
    );
    expect(s(r.saved)).toBe('455');
    expect(s(r.revaluation)).toBe('-20');
    expect(r.leftAccounts).toEqual([]);
  });

  it('shows money on an Account that left as an Outflow, and names the Account', () => {
    const prev = november({
      balances: [...november().balances, bal('gone', '200', 'EUR'), bal('empty', '0', 'USD')],
    });
    const r = run(prev, december());
    // Saved loses 200 × 1.30, Revaluation gains 200 × 0.05
    expect(s(r.saved)).toBe('-105');
    expect(s(r.revaluation)).toBe('-10');
    expect(s(r.outflows)).toBe('1015');
    expect(r.leftAccounts).toEqual(['gone']);
  });

  it('lists an Account the frozen rates cannot price and leaves it out of both lines', () => {
    const r = run(
      november({ balances: [...november().balances, bal('btc', '0.1', 'BTC')] }),
      december({ balances: [...december().balances, bal('btc', '0.2', 'BTC')] }),
    );
    expect(r.unconvertible.accounts).toEqual(['btc']);
    expect(s(r.saved)).toBe('155');
    expect(s(r.revaluation)).toBe('-20');
  });

  it('lists an Account only the previous rates cannot price', () => {
    const r = run(
      november({ balances: [...november().balances, bal('btc', '0.1', 'BTC')] }),
      december({
        balances: [...december().balances, bal('btc', '0.2', 'BTC')],
        rates: [...december().rates, rate('BTC', '90000', CUR_DAY)],
      }),
    );
    expect(r.unconvertible.accounts).toEqual(['btc']);
    expect(s(r.saved)).toBe('155');
  });

  it("counts an Inflow on the window's first day, the day after the previous close", () => {
    const r = run(november(), december(), USD, [inflow('first-day', '250', 'USD', '2026-12-12')]);
    expect(s(r.inflows)).toBe('250');
  });

  it('lists an Inflow with no rate on its day and counts the rest', () => {
    const r = run(november(), december(), USD, [
      ...inflows,
      inflow('btc-dec', '0.01', 'BTC', '2026-12-28'),
    ]);
    expect(r.unconvertible.inflows).toEqual(['btc-dec']);
    expect(s(r.inflows)).toBe('910');
  });

  it('has zero Inflows, not none, when two closes fall on one day', () => {
    const r = run(november(), december({ takenOn: PREV_DAY, rates: november().rates }));
    expect(r.window).toEqual({ from: '2026-12-12', to: PREV_DAY });
    expect(s(r.inflows)).toBe('0');
    expect(s(r.outflows)).toBe(`-${s(r.saved)}`);
  });

  it('passes the month, its kind and its comment through', () => {
    const r = run(november(), december());
    expect(r.month).toEqual(ym('2026-12'));
    expect(r.kind).toBe('closed');
    expect(r.comment).toBe('new year');
  });
});

describe('monthResult, display currency the frozen rates do not hold', () => {
  it('cannot convert a month whose own rates lack it, and does not show zero', () => {
    const r = run(november(), december(), c('GEL'));
    expect(r.capital).toBeNull();
    expect(r.saved).toBeNull();
    expect(r.revaluation).toBeNull();
    expect(r.outflows).toBeNull();
    expect(r.plannedOutgo).toBeNull();
    expect(r.notConvertible).toBe(true);
    expect(r.includesRevaluation).toBe(false);
    expect(run(november(), december()).notConvertible).toBe(false);
  });

  it('cannot convert Saved when only the previous rates lack it', () => {
    const r = run(
      november(),
      december({ rates: [...december().rates, rate('GEL', '0.37', CUR_DAY)] }),
      c('GEL'),
    );
    expect(r.capital).not.toBeNull();
    expect(r.saved).toBeNull();
    expect(r.revaluation).toBeNull();
    expect(r.notConvertible).toBe(true);
  });
});

describe('monthResult, legacy months', () => {
  it('the cut-over month has Saved as the plain capital change, no rates line, and is flagged', () => {
    const r = run(legacy(), december());
    expect(s(r.saved)).toBe('385'); // 2885 − 2500
    expect(r.revaluation).toBeNull();
    expect(r.includesRevaluation).toBe(true);
    expect(r.window).toEqual({ from: '2026-12-12', to: CUR_DAY });
    expect(s(r.inflows)).toBe('910');
    expect(s(r.outflows)).toBe('525');
    expect(s(r.plannedOutgo)).toBe('2000');
  });

  it('a cut-over month after a legacy row with no writing day counts Inflows from the first of the month', () => {
    const r = run(legacy({ takenOn: null }), december());
    expect(r.window).toEqual({ from: '2026-12-01', to: CUR_DAY });
    // the 11 December receipt now falls inside
    expect(s(r.inflows)).toBe('1910');
  });

  it('legacy → legacy has Saved as the change of the typed totals and nothing else', () => {
    const r = run(
      legacy({ month: ym('2026-10'), takenOn: null }),
      legacy({ totals: [Money.of('2700', USD), Money.of('2100', c('EUR'))] }),
    );
    expect(s(r.saved)).toBe('200');
    expect(s(r.capital)).toBe('2700');
    expect(r.revaluation).toBeNull();
    expect(r.inflows).toBeNull();
    expect(r.outflows).toBeNull();
    expect(r.plannedOutgo).toBeNull();
    expect(r.window).toBeNull();
    expect(r.includesRevaluation).toBe(true);
    expect(r.kind).toBe('legacy');
    expect(r.comment).toBe('from the sheet');
  });

  it('a legacy month in a currency the sheet did not type is not convertible', () => {
    const prev = legacy({ month: ym('2026-10'), takenOn: null });
    const r = run(prev, legacy(), c('KZT'));
    expect(r.notConvertible).toBe(true);
    expect(r.capital).toBeNull();
    expect(r.saved).toBeNull();
    expect(r.includesRevaluation).toBe(false);
    expect(run(prev, legacy()).notConvertible).toBe(false);
  });

  it('the cut-over month is not convertible when the legacy row lacks the display currency', () => {
    const r = run(
      legacy(),
      december({ rates: [...december().rates, rate('KZT', '0.002', CUR_DAY)] }),
      c('KZT'),
    );
    expect(r.capital).not.toBeNull();
    expect(r.saved).toBeNull();
    expect(r.outflows).toBeNull();
    expect(r.notConvertible).toBe(true);
  });

  it('a closed month followed by a legacy one still counts Saved as the plain change', () => {
    const r = run(december(), legacy({ month: ym('2027-01'), takenOn: null }));
    expect(s(r.saved)).toBe('-385');
    expect(r.includesRevaluation).toBe(true);
    expect(r.inflows).toBeNull();
  });
});

describe('monthResult, the first Snapshot', () => {
  it('is the starting point: its capital, and no Saved, Inflows or plan', () => {
    const r = run(null, december());
    expect(s(r.capital)).toBe('2885');
    expect(r.saved).toBeNull();
    expect(r.revaluation).toBeNull();
    expect(r.inflows).toBeNull();
    expect(r.outflows).toBeNull();
    expect(r.plannedOutgo).toBeNull();
    expect(r.window).toBeNull();
    expect(r.includesRevaluation).toBe(false);
    expect(r.notConvertible).toBe(false);
  });

  it('still lists the Accounts its rates cannot price, and says when it cannot convert at all', () => {
    const first = december({ balances: [...december().balances, bal('btc', '1', 'BTC')] });
    expect(run(null, first).unconvertible.accounts).toEqual(['btc']);
    expect(run(null, first, c('GEL')).notConvertible).toBe(true);
    expect(run(null, legacy(), c('KZT')).notConvertible).toBe(true);
  });
});

describe('monthResults', () => {
  it('sorts by month and pairs each Snapshot with the one before it', () => {
    const results = monthResults({
      snapshots: [december(), legacy({ month: ym('2026-10'), takenOn: null }), legacy()],
      inflows,
      history,
      display: USD,
      registry: reg,
    });
    expect(results.map((r) => r.month)).toEqual([ym('2026-10'), ym('2026-11'), ym('2026-12')]);
    expect(results[0]!.saved).toBeNull();
    expect(s(results[1]!.saved)).toBe('0'); // 2500 → 2500
    expect(results[1]!.kind).toBe('legacy');
    expect(s(results[2]!.saved)).toBe('385'); // the cut-over: 2885 − 2500
  });

  it('gives one result per Snapshot, and none without Snapshots', () => {
    const of = (snapshots: Snapshot[]) =>
      monthResults({ snapshots, inflows, history, display: USD, registry: reg });
    expect(of([])).toEqual([]);
    expect(of([december()])).toHaveLength(1);
  });
});
