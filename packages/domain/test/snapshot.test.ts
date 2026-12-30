import { describe, expect, it } from 'vitest';
import {
  CurrencyRegistry,
  Decimal,
  LEGACY_CURRENCIES,
  Money,
  RateMissingError,
  RateTable,
  closableMonth,
  closeWindow,
  nextClose,
  monthPlannedOutgoUsd,
  monthKey,
  parseMonthKey,
  previewSnapshot,
  retakeableSnapshot,
  sideOfClose,
  snapshotCapital,
  snapshotTable,
  upcomingClose,
  type Account,
  type Budget,
  type ClosedSnapshot,
  type Currency,
  type Expense,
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

describe('sideOfClose', () => {
  const at = '2026-12-11T09:00:00.000Z';
  const close = { takenOn: '2026-12-11', takenAt: at };

  it('takes what was written at the very moment of the close for a part of it', () => {
    for (const movesBalance of [true, false]) {
      const side = (createdAt: string) =>
        sideOfClose(close, { on: '2026-12-11', createdAt, movesBalance });
      expect(side('2026-12-11T08:59:59.999Z')).toBe('before');
      expect(side(at)).toBe('before');
      expect(side('2026-12-11T09:00:00.001Z')).toBe('after');
    }
  });
});

describe('retakeableSnapshot', () => {
  const legacy = { id: 'legacy', kind: 'legacy' as const, takenOn: null };
  it('offers the latest closed Snapshot while the month it was taken in is running', () => {
    const latest = closed({ id: 'nov', takenOn: '2026-12-11' });
    expect(retakeableSnapshot([legacy, latest], '2026-12-11')).toBe(latest);
    expect(retakeableSnapshot([legacy, latest], '2026-12-31')).toBe(latest);
  });
  it('offers nothing once the month of the close is over', () => {
    expect(retakeableSnapshot([closed({ takenOn: '2026-12-11' })], '2027-01-01')).toBeNull();
  });
  it('offers nothing when the latest is from the sheet, even one with a day', () => {
    expect(
      retakeableSnapshot(
        [closed({ takenOn: '2026-11-11' }), { ...legacy, takenOn: '2026-12-02' }],
        '2026-12-05',
      ),
    ).toBeNull();
    expect(retakeableSnapshot([legacy], '2026-12-05')).toBeNull();
  });
  it('offers nothing with no Snapshots at all', () => {
    expect(retakeableSnapshot([], '2026-12-05')).toBeNull();
  });
});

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

describe('nextClose', () => {
  const next = (snapshots: Parameters<typeof nextClose>[0], today: string) => {
    const { month, from } = nextClose(snapshots, today);
    return { month: monthKey(month), from };
  };
  const november = [closed({ month: ym('2026-11') })];

  it('names the month that goes on and the first day after it, over the turn of a year', () => {
    const december = { month: '2026-12', from: '2027-01-01' };
    expect(next(november, '2026-12-11')).toEqual(december);
    /* The last day of the month is still the month. */
    expect(next(november, '2026-12-31')).toEqual(december);
    expect(closableMonth(november, '2026-12-31')).toBeNull();
  });
  it('is the same month on the first day of the next one, and then it can be closed', () => {
    expect(next(november, '2027-01-01')).toEqual({ month: '2026-12', from: '2027-01-01' });
    expect(closableMonth(november, '2027-01-01')).toEqual(ym('2026-12'));
  });
  it('goes on from the last month of the sheet', () => {
    const sheet = [legacy({ month: ym('2026-10') }), legacy({ month: ym('2026-11') })];
    expect(next(sheet, '2026-12-30')).toEqual({ month: '2026-12', from: '2027-01-01' });
  });
  it('with two months unclosed names the earlier, and after its close the later', () => {
    const october = closed({ month: ym('2026-10') });
    expect(next([october], '2027-01-05')).toEqual({ month: '2026-11', from: '2026-12-01' });
    expect(next([october, ...november], '2026-12-30')).toEqual({
      month: '2026-12',
      from: '2027-01-01',
    });
  });
  it('with nothing closed is last month, which is over already', () => {
    expect(next([], '2027-01-01')).toEqual({ month: '2026-12', from: '2027-01-01' });
    expect(next([], '2026-02-28')).toEqual({ month: '2026-01', from: '2026-02-01' });
  });
});

describe('upcomingClose', () => {
  const november = [closed({ month: ym('2026-11') })];
  it('is told up to the last day of the month and not on the first of the next', () => {
    expect(upcomingClose(november, '2026-12-31')).toEqual({
      month: ym('2026-12'),
      from: '2027-01-01',
    });
    expect(upcomingClose(november, '2027-01-01')).toBeNull();
  });
  it('is not told while there is a month to close, and never with nothing closed', () => {
    expect(upcomingClose([closed({ month: ym('2026-10') })], '2026-12-30')).toBeNull();
    expect(upcomingClose([], '2026-12-31')).toBeNull();
    expect(upcomingClose([], '2027-01-01')).toBeNull();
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

describe('monthPlannedOutgoUsd', () => {
  const november = ym('2026-11');
  // 1 EUR = 1.25 USD, 1 RUB = 0.0125 USD, as frozen on the day of the close.
  const table = new RateTable(
    '2026-12-12',
    [rate('EUR', '1.25', '2026-12-12'), rate('RUB', '0.0125', '2026-12-12')],
    reg,
  );
  const expense = (over: Partial<Expense> = {}): Expense => ({
    id: 'e1',
    categoryId: 'c1',
    name: 'Rent',
    amount: Money.of('100', c('EUR')),
    period: 'monthly',
    billingDay: 5,
    billingMonth: null,
    activeFrom: '2025-01-01',
    activeTo: null,
    ...over,
  });
  const budget = (over: Partial<Budget> = {}): Budget => ({
    id: 'b1',
    name: 'Groceries',
    icon: null,
    monthlyLimit: Money.of('8000', c('RUB')),
    activeFrom: '2025-01-01',
    activeTo: null,
    ...over,
  });
  const plan = (expenses: Expense[], budgets: Budget[] = []) =>
    monthPlannedOutgoUsd({ expenses, budgets, month: november, table });

  it('adds the Expenses and Budget limits active on the last day of the month, in dollars', () => {
    // 100 EUR × 1.25 + 8000 RUB × 0.0125 = 125 + 100
    expect(plan([expense()], [budget()])._unsafeUnwrap()?.toFixed()).toBe('225');
  });

  it('spreads a yearly Expense over twelve months, as the plan on Home does', () => {
    const yearly = expense({ amount: Money.of('1200', c('USD')), period: 'yearly' });
    expect(plan([yearly])._unsafeUnwrap()?.toFixed()).toBe('100');
  });

  it('counts an Expense that runs to the last day, and not one that ended mid-month', () => {
    const toTheEnd = expense({ id: 'e2', activeTo: '2026-11-30' });
    const endedOnThe15th = expense({ id: 'e3', activeTo: '2026-11-15' });
    expect(plan([toTheEnd, endedOnThe15th])._unsafeUnwrap()?.toFixed()).toBe('125');
  });

  it('leaves out what starts only in the next month', () => {
    const next = budget({ activeFrom: '2026-12-01' });
    expect(plan([expense()], [next])._unsafeUnwrap()?.toFixed()).toBe('125');
  });

  it('is null when nothing was planned for the month', () => {
    expect(plan([expense()])._unsafeUnwrap()).not.toBeNull();
    expect(plan([], [])._unsafeUnwrap()).toBeNull();
    expect(plan([expense({ activeFrom: '2026-12-01' })])._unsafeUnwrap()).toBeNull();
  });

  it('is zero, not null, when what was planned adds up to nothing', () => {
    const free = budget({ monthlyLimit: Money.of('0', c('RUB')) });
    expect(plan([], [free])._unsafeUnwrap()?.toFixed()).toBe('0');
  });

  it('refuses, naming the currency, when something planned has no rate that day', () => {
    const inBitcoin = expense({ id: 'e2', amount: Money.of('0.01', c('BTC')) });
    const result = plan([expense(), inBitcoin]);
    expect(result._unsafeUnwrapErr()).toBeInstanceOf(RateMissingError);
    expect(result._unsafeUnwrapErr()).toMatchObject({ base: 'BTC', date: '2026-12-12' });
  });

  it('refuses the same way for a Budget limit without a rate', () => {
    const inBitcoin = budget({ monthlyLimit: Money.of('0.01', c('BTC')) });
    expect(plan([expense()], [inBitcoin])._unsafeUnwrapErr()).toMatchObject({ base: 'BTC' });
  });

  /* The person took the dollar off the list. The figure is frozen in dollars all the same. */
  it('is the same to the last digit with no dollar on the list', () => {
    const noDollars = new RateTable(
      '2026-12-12',
      [rate('EUR', '1.1637', '2026-12-12'), rate('RUB', '0.0125', '2026-12-12')],
      new CurrencyRegistry([c('EUR'), c('RUB')]),
    );
    const own = (expenses: Expense[], budgets: Budget[]) =>
      monthPlannedOutgoUsd({ expenses, budgets, month: november, table: noDollars });
    // 859.33 EUR × 1.1637 + 8000 RUB × 0.0125 = 1000.002321 + 100
    const rent = expense({ amount: Money.of('859.33', c('EUR')) });
    expect(own([rent], [budget()])._unsafeUnwrap()?.toFixed()).toBe('1100.002321');
    expect(own([], [])._unsafeUnwrap()).toBeNull();
  });

  it('names the currency without a rate with no dollar on the list too', () => {
    const noDollars = new RateTable(
      '2026-12-12',
      [rate('EUR', '1.25', '2026-12-12')],
      new CurrencyRegistry([c('EUR'), c('RUB')]),
    );
    const result = monthPlannedOutgoUsd({
      expenses: [expense()],
      budgets: [budget()],
      month: november,
      table: noDollars,
    });
    expect(result._unsafeUnwrapErr()).toMatchObject({ code: 'RATE_MISSING', base: 'RUB' });
  });
});

describe('previewSnapshot', () => {
  const account = (over: Partial<Account> = {}): Account => ({
    id: 'a1',
    name: 'Main',
    bank: 'N26',
    country: 'DE',
    kind: 'bank_account',
    cardType: null,
    isSpending: false,
    isPinned: false,
    sortOrder: 0,
    archived: false,
    balance: Money.of('1500.50', c('EUR')),
    ...over,
  });
  const preview = previewSnapshot({
    month: ym('2026-11'),
    today: '2026-12-12',
    accounts: [
      account(),
      account({ id: 'a2', archived: true, balance: Money.of('9', c('USD')) }),
      account({ id: 'a3', balance: Money.of('-20', c('RUB')) }),
    ],
    rates: [
      rate('EUR', '1.25', '2026-12-10'),
      { ...rate('RUB', '0.0125', '2026-12-12'), source: 'manual' },
    ],
    plannedOutgoUsd: new Decimal('225'),
    comment: 'Отпуск',
  });

  it('freezes the balance of every Account that is not archived', () => {
    expect(preview.balances.map((b) => [b.accountId, b.amount.toString()])).toEqual([
      ['a1', Money.of('1500.50', c('EUR')).toString()],
      ['a3', Money.of('-20', c('RUB')).toString()],
    ]);
  });

  it('is taken today, for the month it closes, with the plan and the comment it was given', () => {
    expect(preview).toMatchObject({
      id: 'preview',
      kind: 'closed',
      month: ym('2026-11'),
      takenOn: '2026-12-12',
      comment: 'Отпуск',
    });
    expect(preview.plannedOutgoUsd?.toFixed()).toBe('225');
  });

  it('dates every rate the day it is taken, whatever day it was published', () => {
    expect(preview.rates.map((r) => [r.base, r.value.toFixed(), r.date])).toEqual([
      ['EUR', '1.25', '2026-12-12'],
      ['RUB', '0.0125', '2026-12-12'],
    ]);
  });
});
