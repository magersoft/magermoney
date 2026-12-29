import { describe, expect, it } from 'vitest';
import {
  CLOSE_PAYOUT_DAY,
  CurrencyRegistry,
  Decimal,
  Money,
  PAYOUT_EARLY_DAYS,
  closeReminder,
  beforeMark,
  type IncomeSource,
  type Inflow,
  type YearMonth,
} from '../src/index.js';

const reg = CurrencyRegistry.sample();
const RUB = reg.get('RUB')._unsafeUnwrap();
const NOVEMBER: YearMonth = { year: 2026, month: 11 };

const source = (over: Partial<IncomeSource> = {}): IncomeSource => ({
  id: 'salary',
  name: 'Salary',
  grossAmount: Money.of('300000', RUB),
  taxRate: new Decimal('0.13'),
  commissionRate: new Decimal('0'),
  payDays: [5],
  isPrimary: true,
  defaultAccountId: null,
  activeFrom: '2025-01-01',
  activeTo: null,
  ...over,
});
let seq = 0;
const received = (receivedOn: string, incomeSourceId = 'salary'): Inflow => ({
  id: `i${++seq}`,
  incomeSourceId,
  amount: Money.of('100000', RUB),
  receivedOn,
  realisedRateToUsd: null,
  accountId: null,
  creditedAmount: null,
  note: null,
});
const remind = (today: string, sources: IncomeSource[], inflows: Inflow[] = []) =>
  closeReminder({ closable: NOVEMBER, sources, inflows, today });

it('requires a decision about missing money before hiding any date', () => {
  const job = source({ payDays: [10, 25] });
  const check = (days: string[], today = '2026-12-29', s = job) =>
    beforeMark(
      s,
      days.map((d) => received(d)),
      today,
      '2026-12-05',
    );
  const first = ['2026-12-10'];
  expect(check(first)).toEqual({ missing: ['2026-12-25'] });
  const both = [...first, '2026-12-25'];
  expect(check(both)).toEqual({ record: true });
  expect(check([...both, '2026-12-29'])).toBeNull();
  expect(
    check([...both, '2026-12-29'], '2027-01-11', { ...job, paidThrough: '2027-01-10' }),
  ).toEqual({ record: true });
  expect(beforeMark(job, [], '2026-12-25')).toEqual({ missing: ['2026-12-10'] });
  expect(beforeMark({ ...job, activeFrom: '2027-01-01' }, [], '2026-12-25')).toEqual({
    record: true,
  });
  expect(
    beforeMark(job, [received('2026-12-25'), received('2026-12-10')], '2026-12-25'),
  ).toBeNull();
  expect(beforeMark(job, [received('2026-12-29', 'other')], '2026-12-29', '2026-12-27')).toEqual({
    record: true,
  });
});

describe('closeReminder', () => {
  it('does not wait for a marked day or move its early receipt to the next day', () => {
    const marked = { paidThrough: '2026-12-05' };
    expect(
      remind('2026-12-08', [source({ ...marked, payDays: [5, 8] })], [received('2026-12-08')])
        ?.state,
    ).toBe('ready');
    expect(remind('2026-12-01', [source(marked)])?.state).toBe('ready');
    expect(
      remind('2026-12-05', [source({ ...marked, payDays: [5, 8] })], [received('2026-12-04')])
        ?.state,
    ).toBe('waiting');
  });
  it('waits for payouts due by the 10th and counts pay that comes up to five days early', () => {
    expect(CLOSE_PAYOUT_DAY).toBe(10);
    expect(PAYOUT_EARLY_DAYS).toBe(5);
  });

  it('says nothing when no month can be closed', () => {
    expect(
      closeReminder({ closable: null, sources: [source()], inflows: [], today: '2026-12-03' }),
    ).toBeNull();
  });

  it('is ready when no source pays between the 1st and the 10th', () => {
    expect(remind('2026-12-03', [source({ payDays: [15, 25] })])).toEqual({
      month: NOVEMBER,
      state: 'ready',
    });
  });

  it('waits for a salary due on the 5th that has not arrived', () => {
    expect(remind('2026-12-03', [source()])).toEqual({
      month: NOVEMBER,
      state: 'waiting',
      pending: ['Salary'],
    });
  });

  it('is ready once the salary arrives on its day', () => {
    expect(remind('2026-12-06', [source()], [received('2026-12-05')])).toEqual({
      month: NOVEMBER,
      state: 'ready',
    });
  });

  it('counts pay that came four days early, on the last day of the previous month', () => {
    const early = [received('2026-11-30')];
    expect(remind('2026-12-05', [source({ payDays: [4] })], early)?.state).toBe('ready');
  });

  it('counts pay that came exactly five days early', () => {
    expect(remind('2026-12-06', [source()], [received('2026-11-30')])?.state).toBe('ready');
  });

  it('counts early pay even before its due day has come', () => {
    expect(remind('2026-12-03', [source()], [received('2026-12-02')])?.state).toBe('ready');
  });

  it('still waits when the pay came six days early', () => {
    const tooEarly = [received('2026-11-30')];
    expect(remind('2026-12-07', [source({ payDays: [6] })], tooEarly)).toEqual({
      month: NOVEMBER,
      state: 'waiting',
      pending: ['Salary'],
    });
  });

  it('does not count an Inflow dated after today', () => {
    const later = [received('2026-12-08')];
    expect(remind('2026-12-06', [source()], later)?.state).toBe('waiting');
    expect(remind('2026-12-08', [source()], later)?.state).toBe('ready');
  });

  it('waits when a source owes two payouts by the 10th and one has arrived, and names it once', () => {
    expect(remind('2026-12-09', [source({ payDays: [3, 8] })], [received('2026-12-03')])).toEqual({
      month: NOVEMBER,
      state: 'waiting',
      pending: ['Salary'],
    });
  });

  it('matches each payout to the earliest Inflow it can take, in date order', () => {
    // the 1st takes 30 November, which leaves 8 December for the 9th; taking
    // 8 December for the 1st would leave the 9th with nothing in its range
    const inflows = [received('2026-12-08'), received('2026-11-30')];
    expect(remind('2026-12-09', [source({ payDays: [1, 9] })], inflows)?.state).toBe('ready');
  });

  it("does not count another source's Inflow", () => {
    const sources = [source(), source({ id: 'advance', name: 'Advance', payDays: [20] })];
    expect(remind('2026-12-06', sources, [received('2026-12-05', 'advance')])).toEqual({
      month: NOVEMBER,
      state: 'waiting',
      pending: ['Salary'],
    });
  });

  it('names only the sources still owed, in their order', () => {
    const sources = [
      source({ id: 'a', name: 'Advance', payDays: [2] }),
      source({ id: 'b', name: 'Bonus', payDays: [7] }),
      source({ id: 'c', name: 'Consulting', payDays: [9] }),
    ];
    expect(remind('2026-12-08', sources, [received('2026-12-07', 'b')])).toEqual({
      month: NOVEMBER,
      state: 'waiting',
      pending: ['Advance', 'Consulting'],
    });
  });

  it('never waits for an irregular source, which has no pay days', () => {
    expect(remind('2026-12-03', [source({ payDays: [] })])?.state).toBe('ready');
  });

  it('does not wait for a source that has ended', () => {
    expect(remind('2026-12-03', [source({ activeTo: '2026-11-30' })])?.state).toBe('ready');
  });

  it('looks at the 1st to the 10th of the current month only', () => {
    // the 20th's payout is not waited for, and November's pay days are history
    const s = source({ payDays: [5, 20] });
    expect(remind('2026-12-25', [s], [received('2026-12-05')])?.state).toBe('ready');
    expect(remind('2026-12-25', [s])?.state).toBe('waiting');
  });
});
