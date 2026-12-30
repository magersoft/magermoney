import { describe, expect, it } from 'vitest';
import {
  CurrencyRegistry,
  Decimal,
  Money,
  RateTable,
  type Budget,
  type ClosedSnapshot,
  type DatedAccount,
  type Expense,
  type IncomeSource,
} from '@magermoney/domain';
import {
  buildDashboard,
  type DashboardInput,
} from '../src/modules/dashboard/application/build-dashboard.js';

/** Invented records. November is closed on 10 December, today is Monday 28 December. */
const reg = CurrencyRegistry.sample();
const m = (amount: string, code = 'USD') => Money.of(amount, reg.get(code)._unsafeUnwrap());
const TODAY = '2026-12-28';
const table = new RateTable(
  TODAY,
  [{ base: 'EUR', quote: 'USD', value: new Decimal('1.2'), date: TODAY, source: 'api' }],
  reg,
);
const account = (id: string, balance: Money, over: Partial<DatedAccount> = {}): DatedAccount => ({
  id,
  name: id,
  bank: 'Bank',
  country: 'DE',
  kind: 'card',
  cardType: 'debit',
  isSpending: true,
  isPinned: false,
  sortOrder: 0,
  archived: false,
  balance,
  updatedOn: TODAY,
  ...over,
});
const source = (over: Partial<IncomeSource> = {}): IncomeSource => ({
  id: 's1',
  name: 'Job',
  grossAmount: m('3000'),
  taxRate: new Decimal(0),
  commissionRate: new Decimal(0),
  payDays: [5, 20],
  isPrimary: true,
  defaultAccountId: null,
  activeFrom: '2026-01-01',
  activeTo: null,
  ...over,
});
const expense = (over: Partial<Expense> = {}): Expense => ({
  id: 'e1',
  categoryId: 'c',
  name: 'Rent',
  amount: m('1000'),
  period: 'monthly',
  billingDay: 2,
  billingMonth: null,
  activeFrom: '2026-01-01',
  activeTo: null,
  ...over,
});
const budget: Budget = {
  id: 'b1',
  name: 'Groceries',
  icon: null,
  monthlyLimit: m('310'),
  activeFrom: '2026-01-01',
  activeTo: null,
};
const november: ClosedSnapshot = {
  id: 'nov',
  month: { year: 2026, month: 11 },
  kind: 'closed',
  takenOn: '2026-12-10',
  balances: [{ accountId: 'card', amount: m('5000') }],
  rates: [],
  plannedOutgoUsd: null,
  comment: null,
};
const capitalOf = (accounts: DatedAccount[]) => ({
  total: m('4900'),
  availableUntilPayday: m('4900'),
  unconvertible: [],
  unwritten: 0,
  groups: [{ bank: 'Bank', country: 'DE', accounts, total: m('0'), unconvertible: [] }],
  archived: [],
});
const input = (over: Partial<DashboardInput> = {}): DashboardInput => {
  const accounts = [...(over.accounts ?? [account('card', m('4900'))])];
  return {
    capital: capitalOf(accounts),
    accounts,
    assets: [],
    sources: [source({ activeFrom: '2027-01-01' })],
    expenses: [expense()],
    budgets: [budget],
    inflows: [],
    transfers: [],
    spends: [],
    snapshots: [november],
    table,
    registry: reg,
    display: 'USD',
    today: TODAY,
    oldAfter: 30,
    ...over,
  };
};
const saved = (month: number, amount: string | null) => ({
  month: { year: 2026, month },
  saved: amount === null ? null : m(amount),
  withRates: false,
  incomplete: false,
});

describe('the plan and the recorded Spends', () => {
  /* The rent of the 15th, 1000, and 1000 gone from the card since the close. */
  const taken = { ...november, takenAt: '2026-12-10T09:00:00.000Z' };
  const bought = {
    accountId: 'card',
    accountAmount: m('1000'),
    spentOn: '2026-12-20',
    knownAt: '2026-12-20T12:00:00.000Z',
  };
  const progress = (over: Partial<DashboardInput>) =>
    buildDashboard(
      input({
        accounts: [account('card', m('4000'))],
        expenses: [expense({ billingDay: 15 })],
        snapshots: [taken],
        ...over,
      }),
    )!.progress;

  it('does not take a recorded purchase for a rent that has gone', () => {
    const of = (over: Partial<DashboardInput>) => {
      const p = progress(over);
      return p.kind === 'fact' && [p.outflows, p.ahead].map(String);
    };
    expect(of({})).toEqual(['1000', '0']);
    expect(of({ spends: [] })).toEqual(['1000', '0']);
    expect(of({ spends: [bought] })).toEqual(['1000', '1000']);
  });

  it('has no fact while the list of them never came: an empty one would be a guess', () => {
    expect(progress({ spends: null })).toMatchObject({
      kind: 'plan',
      why: { code: 'spends-not-loaded' },
    });
  });
});

describe('buildDashboard', () => {
  it('keeps the home plan independent of category display rounding', () => {
    const table = new RateTable(
      TODAY,
      [{ base: 'EUR', quote: 'USD', value: new Decimal('1.0837'), date: TODAY, source: 'api' }],
      reg,
    );
    const expenses = ['9.99', '7.99', '4.99'].map((price, i) =>
      expense({ id: String(i), categoryId: String(i), amount: m(price) }),
    );
    const { progress } = buildDashboard(
      input({
        table,
        expenses,
        accounts: [],
        capital: {
          ...capitalOf([]),
          total: m('0', 'EUR'),
          availableUntilPayday: m('0', 'EUR'),
          groups: [],
        },
        budgets: [],
        snapshots: null,
        display: 'EUR',
      }),
    )!;
    if (progress.kind !== 'plan') throw new Error('expected the plan alone');
    expect(progress.plan.round().toString()).toBe('21.2');
  });

  it('still counts the budget in the home plan without any expenses', () => {
    const { progress } = buildDashboard(input({ expenses: [], snapshots: null }))!;
    if (progress.kind !== 'plan') throw new Error('expected the plan alone');
    expect(progress.plan.toString()).toBe('310');
  });

  it('sets the plan against what has gone since the close', () => {
    const d = buildDashboard(input())!;
    if (d.progress.kind !== 'fact') throw new Error(`no fact: ${JSON.stringify(d.progress)}`);
    expect(d.progress.outflows.toString()).toBe('100');
    expect(d.progress.left.toString()).toBe('210');
    expect(d.period).toEqual({ from: '2026-12-11', to: '2027-01-10', days: 31 });
    expect(d.asOf).toBe(d.progress.asOf);
  });

  it.each([
    ['the months', { snapshots: null }],
    ['the transfers', { transfers: null }],
  ])('has the plan alone, and offers no close, while %s have not come', (_, missing) => {
    const { progress } = buildDashboard(input(missing))!;
    if (progress.kind !== 'plan') throw new Error('expected the plan alone');
    expect(progress.why).toEqual({ code: 'not-loaded' });
    expect(progress.closable).toBeNull();
    expect(progress.plan.toString()).toBe('1310');
  });

  it('knows of a yearly payment inside the month since the close', () => {
    const yearly = (billingMonth: number) =>
      expense({ id: 'y', period: 'yearly', billingDay: 5, billingMonth });
    expect(buildDashboard(input({ expenses: [yearly(1)] }))!.yearlyDue).toBe(true);
    expect(buildDashboard(input({ expenses: [yearly(2)] }))!.yearlyDue).toBe(false);
  });

  it('has no day for the balances while one of them was never written down', () => {
    const accounts = [account('card', m('1')), account('cash', m('0'), { updatedOn: null })];
    expect(buildDashboard(input({ accounts }))!.asOf).toBeNull();
    const savings = account('savings', m('9'), { isSpending: false, updatedOn: '2026-11-01' });
    expect(buildDashboard(input({ accounts: [account('card', m('1')), savings] }))!.asOf).toBe(
      TODAY,
    );
  });

  it('counts the days to pay day, and how much of the wait is over', () => {
    const { payday } = buildDashboard(input({ sources: [source()] }))!;
    expect(payday).toMatchObject({ date: '2027-01-05', days: 8, name: 'Job' });
    expect(payday!.amount.toString()).toBe('1500');
    /* The payout before it was on 20 December: 8 of the 16 days are over. */
    expect(payday!.waited).toBe(0.5);
  });

  it('uses the earliest active source unless a scheduled primary takes precedence', () => {
    expect(buildDashboard(input({ sources: [source({ payDays: [] })] }))!.payday).toBeNull();
    const early = source({ id: 'side', name: 'Side', isPrimary: false, payDays: [2] });
    const paid = source({ paidThrough: '2027-01-20' });
    const home = buildDashboard(input({ sources: [paid, early] }))!;
    expect(home.payday).toMatchObject({ name: 'Job', date: '2027-02-05' });
    expect(
      home.calendar
        .flatMap((d) => d.events)
        .filter((e) => e.kind === 'payout')
        .map((e) => e.name),
    ).toEqual(['Side']);
    expect(
      buildDashboard(input({ sources: [{ ...paid, isPrimary: false }, early] }))!.payday,
    ).toMatchObject({ name: 'Side', date: '2027-01-02' });
  });

  it('lays out five whole weeks from the Monday of this one', () => {
    const d = buildDashboard(input({ today: '2026-12-30', sources: [source()] }))!;
    expect(d.calendar).toHaveLength(35);
    expect(d.calendar[0]).toEqual({ date: '2026-12-28', past: true, events: [] });
    expect(d.calendar[2]).toMatchObject({ date: '2026-12-30', past: false });
    expect(d.calendar.at(-1)!.date).toBe('2027-01-31');
    const with_ = d.calendar.filter((day) => day.events.length).map((day) => day.date);
    expect(with_).toEqual(['2027-01-02', '2027-01-05', '2027-01-20']);
  });

  it('keeps the full annual charge on its calendar day when Plan shows a monthly amount', () => {
    const annual = expense({ period: 'yearly', amount: m('172.43'), billingMonth: 1 });
    const home = buildDashboard(input({ expenses: [annual] }))!;
    const day = home.calendar.find((item) => item.date === '2027-01-02');
    expect(day?.events.map((event) => event.amount.toString())).toEqual(['172.43']);
  });

  it('counts the expenses no day of the calendar can have', () => {
    const undated = expense({ id: 'e2', billingDay: null });
    const over = expense({ id: 'e3', billingDay: null, activeTo: '2026-11-30' });
    expect(buildDashboard(input({ expenses: [expense(), undated, over] }))!.undatedExpenses).toBe(
      1,
    );
  });

  it('keeps the last six months that have a Saved', () => {
    const savings = [null, '1', '2', '3', '4', '5', '6', '-7'].map((a, i) => saved(i + 4, a));
    const months = buildDashboard(input({ savings }))!.saved;
    expect(months.map((x) => x.saved.toString())).toEqual(['2', '3', '4', '5', '6', '-7']);
  });

  it('adds up every currency, the largest first and what has no rate last', () => {
    const accounts = [
      account('kopilka', m('100', 'RUB')),
      account('dollars', m('100')),
      account('cash', m('200', 'EUR')),
      account('deposit', m('50', 'EUR')),
    ];
    const { currencies } = buildDashboard(input({ accounts }))!;
    expect(currencies.map((c) => [c.code, c.value?.toString() ?? null, c.share])).toEqual([
      ['EUR', '300', 0.75],
      ['USD', '100', 0.25],
      ['RUB', null, null],
    ]);
    expect(currencies[0]!.accounts.map((a) => a.id)).toEqual(['cash', 'deposit']);
  });

  it('has no share for a currency in debt', () => {
    const accounts = [account('dollars', m('100')), account('credit', m('-10', 'EUR'))];
    const { currencies, owed } = buildDashboard(input({ accounts }))!;
    expect(currencies.map((c) => c.share)).toEqual([1, null]);
    expect(owed.map((x) => x.toString())).toEqual(['-10']);
  });

  it('is undefined until capital, rates and the display currency exist', () => {
    expect(buildDashboard(input({ capital: undefined }))).toBeUndefined();
    expect(buildDashboard(input({ table: undefined }))).toBeUndefined();
    expect(buildDashboard(input({ display: 'XXX' }))).toBeUndefined();
  });
});
