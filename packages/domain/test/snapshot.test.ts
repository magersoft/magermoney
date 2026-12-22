import { describe, expect, it } from 'vitest';
import {
  CurrencyRegistry,
  Decimal,
  LEGACY_CURRENCIES,
  Money,
  closableMonth,
  closeWindow,
  parseMonthKey,
  snapshotCapital,
  snapshotTable,
  type ClosedSnapshot,
  type Currency,
  type LegacySnapshot,
  type Rate,
  type YearMonth,
} from '../src/index.js';

const reg = CurrencyRegistry.sample();
const c = (code: string) => reg.get(code)._unsafeUnwrap();
const ym = (key: string): YearMonth => parseMonthKey(key)!;
const rate = (base: string, value: string, date: string): Rate => ({
  base,
  quote: 'USD',
  value: new Decimal(value),
  date,
  source: 'api',
});
const closed = (over: Partial<ClosedSnapshot> = {}): ClosedSnapshot => ({
  id: 'closed',
  month: ym('2026-11'),
  kind: 'closed',
  takenOn: '2026-12-11',
  balances: [],
  rates: [],
  plannedOutgoUsd: null,
  comment: null,
  ...over,
});
const legacy = (over: Partial<LegacySnapshot> = {}): LegacySnapshot => ({
  id: 'legacy',
  month: ym('2026-10'),
  kind: 'legacy',
  takenOn: null,
  totals: [Money.of('1000', c('USD')), Money.of('800', c('EUR')), Money.of('90000', c('RUB'))],
  comment: null,
  ...over,
});
/** A high-precision oracle for sums, independent of Money's 40-digit arithmetic. */
const Hi = Decimal.clone({ precision: 1_000 });

describe('closableMonth', () => {
  it('offers last month when nothing has been closed yet', () => {
    expect(closableMonth([], '2026-12-07')).toEqual(ym('2026-11'));
    expect(closableMonth([], '2027-01-01')).toEqual(ym('2026-12'));
  });
  it('offers nothing while the month after the latest Snapshot is still running', () => {
    expect(closableMonth([closed({ month: ym('2026-11') })], '2026-12-07')).toBeNull();
  });
  it('offers the month after the latest Snapshot once it is over', () => {
    expect(closableMonth([closed({ month: ym('2026-10') })], '2026-12-07')).toEqual(ym('2026-11'));
    expect(closableMonth([closed({ month: ym('2026-11') })], '2027-01-02')).toEqual(ym('2026-12'));
  });
  it('offers the earliest unclosed month, not the latest one that is over', () => {
    expect(closableMonth([closed({ month: ym('2026-10') })], '2027-02-15')).toEqual(ym('2026-11'));
  });
  it('counts a legacy Snapshot like a closed one', () => {
    expect(closableMonth([legacy({ month: ym('2026-10') })], '2026-12-07')).toEqual(ym('2026-11'));
    expect(closableMonth([legacy({ month: ym('2026-11') })], '2026-12-07')).toBeNull();
  });
  it('finds the latest Snapshot wherever it sits in the list', () => {
    const snapshots = [
      legacy({ month: ym('2026-08') }),
      closed({ month: ym('2026-10') }),
      legacy({ month: ym('2026-09') }),
    ];
    expect(closableMonth(snapshots, '2026-12-07')).toEqual(ym('2026-11'));
  });
});

describe('closeWindow', () => {
  it('runs from the day after the previous close to this close, inclusive', () => {
    const previous = closed({ month: ym('2026-11'), takenOn: '2026-12-12' });
    expect(closeWindow(previous, ym('2026-12'), '2027-01-11')).toEqual({
      from: '2026-12-13',
      to: '2027-01-11',
    });
  });
  it('starts the day after a legacy row whose writing day is known', () => {
    const previous = legacy({ month: ym('2026-11'), takenOn: '2026-12-11' });
    expect(closeWindow(previous, ym('2026-12'), '2027-01-11')).toEqual({
      from: '2026-12-12',
      to: '2027-01-11',
    });
  });
  it('starts on the first of the month after a legacy row with no writing day', () => {
    const previous = legacy({ month: ym('2026-11'), takenOn: null });
    expect(closeWindow(previous, ym('2026-12'), '2027-01-11')).toEqual({
      from: '2026-12-01',
      to: '2027-01-11',
    });
  });
  it('starts on the first of the month when there is no previous Snapshot', () => {
    expect(closeWindow(null, ym('2026-12'), '2027-01-11')).toEqual({
      from: '2026-12-01',
      to: '2027-01-11',
    });
  });
  it('is empty, not an error, when two closes fall on one day', () => {
    const previous = closed({ month: ym('2026-12'), takenOn: '2027-01-11' });
    const window = closeWindow(previous, ym('2027-01'), '2027-01-11');
    expect(window).toEqual({ from: '2027-01-12', to: '2027-01-11' });
    expect(window.from > window.to).toBe(true);
  });
});

describe('snapshotTable', () => {
  it('is the frozen rates, dated the day the Snapshot was taken', () => {
    const table = snapshotTable(
      closed({ takenOn: '2026-12-11', rates: [rate('EUR', '1.25', '2026-12-11')] }),
      reg,
    );
    expect(table.date).toBe('2026-12-11');
    expect(table.rateOf('EUR')._unsafeUnwrap().toString()).toBe('1.25');
    expect(table.rateOf('RUB').isErr()).toBe(true);
  });
});

describe('snapshotCapital', () => {
  const frozen = [rate('EUR', '1.25', '2026-12-11'), rate('RUB', '0.0125', '2026-12-11')];
  const balances = [
    { accountId: 'usd', amount: Money.of('100', c('USD')) },
    { accountId: 'eur', amount: Money.of('50', c('EUR')) },
    { accountId: 'rub', amount: Money.of('9000', c('RUB')) },
  ];

  it('sums a closed Snapshot at its own frozen rates', () => {
    const s = closed({ balances, rates: frozen });
    // 100 USD + 50 × 1.25 + 9000 × 0.0125 = 100 + 62.5 + 112.5
    const usd = snapshotCapital(s, c('USD'), reg);
    expect(usd.total?.toString()).toBe('275');
    expect(usd.total?.currency.code).toBe('USD');
    expect(usd.unconvertible).toEqual([]);
    // the same in EUR: 100 / 1.25 + 50 + 112.5 / 1.25 = 80 + 50 + 90
    expect(snapshotCapital(s, c('EUR'), reg).total?.toString()).toBe('220');
  });

  it('lists an Account whose currency the frozen rates lack, and leaves it out of the total', () => {
    const s = closed({
      balances: [...balances, { accountId: 'btc', amount: Money.of('0.5', c('BTC')) }],
      rates: frozen,
    });
    const capital = snapshotCapital(s, c('USD'), reg);
    expect(capital.total?.toString()).toBe('275');
    expect(capital.unconvertible).toEqual(['btc']);
  });

  it('cannot convert when the frozen rates do not hold the display currency', () => {
    const s = closed({ balances, rates: frozen });
    const capital = snapshotCapital(s, c('GEL'), reg);
    expect(capital.total).toBeNull();
    expect(capital.unconvertible).toEqual([]);
    expect(snapshotCapital(s, c('USD'), reg).total?.toString()).toBe('275');
  });

  it('cannot convert into a currency the registry does not know, even with a rate for it', () => {
    const unknown: Currency = { code: 'XAU', kind: 'fiat', scale: 2 };
    const s = closed({ balances, rates: [...frozen, rate('XAU', '2000', '2026-12-11')] });
    expect(snapshotCapital(s, unknown, reg).total).toBeNull();
    expect(snapshotCapital(s, c('USD'), reg).total?.toString()).toBe('275');
  });

  it('keeps every digit of every converted balance in the sum', () => {
    const s = closed({
      balances: [
        { accountId: 'big', amount: Money.of('1000000000000000', c('USD')) },
        { accountId: 'small', amount: Money.of('0.000001', c('USD')) },
      ],
      rates: [rate('EUR', '3', '2026-12-11')],
    });
    const table = snapshotTable(s, reg);
    const parts = s.balances.map((b) => table.convert(b.amount, 'EUR')._unsafeUnwrap().amount);
    const expected = parts.reduce((sum, p) => sum.plus(p), new Hi(0));
    const total = snapshotCapital(s, c('EUR'), reg).total!;
    expect(new Hi(total.amount).eq(expected)).toBe(true);
  });

  it('reads a legacy Snapshot as the total typed in the display currency', () => {
    const capital = snapshotCapital(legacy(), c('EUR'), reg);
    expect(capital.total?.toString()).toBe('800');
    expect(capital.total?.currency.code).toBe('EUR');
    expect(capital.unconvertible).toEqual([]);
    expect(snapshotCapital(legacy(), c('RUB'), reg).total?.toString()).toBe('90000');
  });

  it('cannot convert a legacy Snapshot into a currency it has no total in', () => {
    expect(snapshotCapital(legacy(), c('KZT'), reg).total).toBeNull();
    expect(snapshotCapital(legacy(), c('USD'), reg).total?.toString()).toBe('1000');
  });

  it('names the three currencies a legacy Snapshot holds', () => {
    expect(LEGACY_CURRENCIES).toEqual(['USD', 'EUR', 'RUB']);
  });
});
