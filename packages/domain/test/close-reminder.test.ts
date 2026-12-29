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

describe('beforeMark', () => {
  const job = source({
    payDays: [10, 25],
    grossAmount: Money.of('200', RUB),
    taxRate: new Decimal(0),
    commissionRate: new Decimal(0),
  });
  const a = '2026-12-10',
    b = '2026-12-25',
    c = '2027-01-10',
    d = '2027-01-25';
  const pay = (day: string, amount = '100') => ({
    ...received(day),
    amount: Money.of(amount, RUB),
  });
  const check = (inflows: Inflow[], absent: string[] = [], through = c) =>
    beforeMark({
      source: job,
      inflows,
      through,
      today: '2026-12-29',
      closedOn: '2026-12-05',
      absent,
    });
  const confirm = { kind: 'confirm', date: c };
  it('A, B and late pay: neither answering about the past nor its receipt settles the advance', () => {
    expect(check([pay(a)])).toEqual({ kind: 'missing', date: b });
    expect(check([pay(a), pay(b)])).toEqual(confirm);
    expect(check([pay(a)], [b])).toEqual(confirm);
    expect(check([pay(a), pay('2026-12-26')])).toEqual(confirm);
    expect(check([pay(a), pay(b), received('2026-12-29', 'other')])).toEqual(confirm);
  });
  it('G: asks about one missed date at a time even after entering one receipt', () => {
    expect(check([])).toEqual({ kind: 'missing', date: a });
    expect(check([pay('2026-12-29')])).toEqual({ kind: 'missing', date: b });
    expect(check([], [a])).toEqual({ kind: 'missing', date: b });
    expect(check([], [a, b])).toEqual(confirm);
    expect(check([pay(b)], [a])).toEqual(confirm);
  });
  it('does not charge a share for a pay day explicitly reported absent', () => {
    const receipts = [pay(a), pay('2026-12-29')];
    expect(check(receipts)).toEqual(confirm);
    expect(check(receipts, [b])).toBeNull();
  });
  it('does not charge the last share again when it belongs to a closed period', () => {
    const receipts = [pay('2026-12-29')];
    expect(
      beforeMark({
        source: job,
        inflows: receipts,
        today: '2026-12-29',
        through: c,
        closedOn: '2026-12-26',
      }),
    ).toBeNull();
  });
  it('asks before marking a share rounded down to zero without any receipt', () => {
    expect(
      beforeMark({
        source: { ...job, grossAmount: Money.of('0.01', RUB), activeFrom: '2027-01-01' },
        inflows: [],
        today: '2026-12-29',
        through: c,
      }),
    ).toEqual(confirm);
  });
  it('C and early pay: subtracts the past share and requires coverage through the chosen date', () => {
    for (const day of [b, '2026-12-29']) {
      expect(check([pay(a), pay(day, '200')])).toBeNull();
      expect(check([pay(a), pay(day, '200')], [], d)).toEqual({ kind: 'confirm', date: d });
      expect(check([pay(a), pay(day, '300')], [], d)).toBeNull();
    }
    expect(check([pay(a), pay(b), pay('2026-12-29', '1')], [], d)).toEqual({
      kind: 'confirm',
      date: d,
    });
    expect(check([pay(a), pay(b, '199.99')])).toEqual(confirm);
  });
  const again = { kind: 'confirm', date: d };
  const late = '2026-12-26',
    early = '2026-12-29';
  const afterFirst = (inflows: Inflow[], today = '2026-12-29') =>
    beforeMark({
      source: { ...job, paidThrough: c },
      inflows,
      through: d,
      today,
      closedOn: '2026-12-05',
    });
  it.each([
    ['one double payment', [pay(a), pay(early, '200')]],
    ['a late payment and a recorded advance', [pay(a), pay(late), pay(early)]],
    ['a late payment confirmed as including the advance', [pay(a), pay(late)]],
  ] as const)('does not spend the same money twice: %s', (_, receipts) => {
    for (const day of [early, '2027-01-02', '2027-01-09', c])
      expect(afterFirst([...receipts], day)).toEqual(again);
  });
  it('counts all dates through the cutoff and combines split receipts exactly', () => {
    const three = [pay(a), pay(b), pay(early)];
    expect(check(three)).toBeNull();
    expect(check(three, [], d)).toEqual(again);
    expect(check(three, [], '2027-03-10')).toEqual({ kind: 'confirm', date: '2027-03-10' });
    expect(afterFirst([...three, pay(early)])).toBeNull();
    expect(check([pay(a), pay(b), pay(late, '33.33'), pay(early, '66.67')])).toBeNull();
  });
  it('does not cover a full share with a bonus, foreign currency, old or already used money', () => {
    expect(check([pay(a), pay(b), pay(early, '50')])).toEqual(confirm);
    expect(
      check([
        pay(a),
        pay(b),
        { ...pay(early), amount: Money.of('200', reg.get('USD')._unsafeUnwrap()) },
      ]),
    ).toEqual(confirm);
    expect(check([pay(b, '300'), pay(early)])).toEqual(confirm);
    expect(check([pay(a), pay('2026-12-18', '500'), pay(b)])).toEqual(confirm);
    expect(
      beforeMark({
        source: job,
        inflows: [pay('2026-12-22', '300')],
        today: early,
        through: c,
        closedOn: '2026-12-23',
      }),
    ).toEqual(confirm);
    expect(
      beforeMark({ source: job, inflows: [pay(b, '300')], today: early, through: c, closedOn: b }),
    ).toEqual(confirm);
  });
  it('uses the last day without a close, ignores future money, and does not reopen marked days', () => {
    const checkAt = (source: IncomeSource, inflows: Inflow[], today = '2026-12-29') =>
      beforeMark({ source, inflows, today, through: d });
    expect(checkAt(job, [])).toEqual({ kind: 'missing', date: b });
    expect(checkAt({ ...job, activeFrom: '2027-01-01' }, [pay('2026-12-30')])).toEqual({
      kind: 'confirm',
      date: d,
    });
    expect(checkAt({ ...job, paidThrough: c }, [pay('2026-12-29', '200')], '2027-01-11')).toEqual({
      kind: 'confirm',
      date: d,
    });
    expect(checkAt(job, [pay(b, '500')], b)).toBeNull();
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
