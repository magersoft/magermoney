import { describe, expect, it } from 'vitest';
import {
  addDays,
  earlyPayAccounts,
  planProgress,
  type DatedAccount,
  type DatedBalance,
  type IsoDate,
  type PlanProgressInput,
} from '../src/index.js';
import {
  AFTER,
  BEFORE,
  CLOSED_ON,
  USD,
  account,
  budget,
  closed,
  credited,
  expense,
  inflow,
  m,
  source,
  tableOf,
} from './support/plan.js';

/**
 * The pay of $3 000 is due on Sunday, 3 January, and came on Friday the 1st: the
 * balance of $700 written on 28 December is $3 400 now, for $300 has been spent.
 * The plan is $930 of food, $30 a day, so $3 000 less four days of it is expected.
 */
const DUE = '2027-01-03';
const FRIDAY = '2027-01-01';
const at = (on: IsoDate, time = '12:00') => `${on}T${time}:00.000Z`;
const by = (on: IsoDate, amount: string, over: Partial<DatedBalance> = {}): DatedBalance => ({
  amount: m(amount),
  on,
  at: at(on),
  byHand: true,
  ...over,
});
const CLOSE = by(CLOSED_ON, '4000', { at: BEFORE });
const JOURNAL = [CLOSE, by('2026-12-28', '700'), by(FRIDAY, '3400')];

/** The accounts as their journals leave them. */
function world(journals: Record<string, DatedBalance[]>, over: Partial<PlanProgressInput> = {}) {
  const accounts = Object.entries(journals).map(([id, journal]): DatedAccount => {
    const { amount, on, at: updatedAt } = journal.filter((b) => b.byHand).at(-1)!;
    return account(id, journal.at(-1)?.amount ?? amount, { updatedOn: on, updatedAt });
  });
  const input: PlanProgressInput = {
    snapshots: [
      closed(Object.fromEntries(Object.entries(journals).map(([id, j]) => [id, j[0]!.amount]))),
    ],
    accounts,
    transfers: [],
    inflows: [],
    sources: [source({ payDays: [3] })],
    assets: [],
    expenses: [],
    budgets: [budget('food', m('930'))],
    table: tableOf(),
    display: USD,
    today: FRIDAY,
    oldAfter: 30,
    journals: new Map(Object.entries(journals)),
    ...over,
  };
  return input;
}
const early = (journals: Record<string, DatedBalance[]>, over: Partial<PlanProgressInput> = {}) => {
  const p = planProgress(world(journals, over));
  if (p.kind !== 'fact') throw new Error(JSON.stringify(p));
  return p.payEarly;
};
const SAID = [{ source: 'salary', on: FRIDAY }];
/** The balance of Friday, whatever it is. */
const friday = (amount: string) => ({
  card: [{ ...CLOSE, amount: m('5000') }, by('2026-12-28', '700'), by(FRIDAY, amount)],
});

describe('pay that a balance shows before its pay day', () => {
  it('is named with the day the balance had it', () => {
    expect(early({ card: JOURNAL })).toEqual(SAID);
  });

  it('does not ask about a marked payment before or on its date', () => {
    const sources = [source({ payDays: [3], paidThrough: DUE })];
    expect(early({ card: JOURNAL }, { sources })).toEqual([]);
    const due = world({ card: [...JOURNAL, by(DUE, '3300')] }, { today: DUE, sources });
    expect(planProgress(due)).toMatchObject({ kind: 'fact', payEarly: [], payToday: [] });
  });

  it('is named until the pay day, on it, and after it while no newer balance is written', () => {
    for (const today of ['2027-01-02', DUE, '2027-01-04', '2027-01-08'])
      expect(early({ card: JOURNAL }, { today }), today).toEqual(SAID);
  });

  it('is still named once a later balance is lower by what was spent since', () => {
    const later = [...JOURNAL, by('2027-01-02', '3350')];
    expect(early({ card: later }, { today: '2027-01-02' })).toEqual(SAID);
  });

  it('gives way to the question of the pay day itself', () => {
    const p = planProgress(world({ card: [...JOURNAL, by(DUE, '3300')] }, { today: DUE }));
    expect(p).toMatchObject({ payEarly: [], payToday: ['salary'] });
    // Though another Account was written down in the days before.
    const savings = [CLOSE, by(FRIDAY, '3900')];
    expect(early({ card: [...JOURNAL, by(DUE, '3300')], savings }, { today: DUE })).toEqual([]);
  });

  it('is not named once it is recorded, on the account or on none', () => {
    const paid = inflow('pay', m('3000'), FRIDAY);
    expect(early({ card: JOURNAL }, { inflows: [paid] })).toEqual([]);
    // Another one of the source, near the pay day, may be it, whatever its size and its day.
    for (const on of ['2026-12-27', '2026-12-30'])
      expect(early({ card: JOURNAL }, { inflows: [inflow('like', m('1000'), on)] }), on).toEqual(
        [],
      );
  });
});

describe('a rise that is not the pay', () => {
  it('is told by its size: no more than a tenth over it, no less than it and the plan of the days between', () => {
    // 3 000 less a tenth is 2 700, and four days of food are 120 of it.
    const rise = (by: number) => early(friday(String(700 + by)));
    expect(rise(2579)).toEqual([]);
    expect(rise(2580)).toEqual(SAID);
    expect(rise(3300)).toEqual(SAID);
    expect(rise(3301)).toEqual([]);
  });

  it('is never less than half of it, however much was to be charged', () => {
    const over = { expenses: [expense('rent', m('2000'), { billingDay: 30 })] };
    const rise = (by: number) => early(friday(String(700 + by)), over);
    expect(rise(1499)).toEqual([]);
    expect(rise(1500)).toEqual(SAID);
  });

  it('is not made one by what the plan takes after it', () => {
    // 1 700 is not 3 000 less four days of food, and the rent of the day after is no excuse.
    const over = { expenses: [expense('rent', m('1200'), { billingDay: 2 })] };
    for (const today of [FRIDAY, '2027-01-02', DUE])
      expect(early(friday('2400'), { ...over, today }), today).toEqual([]);
  });

  it('may be a slip put right on the same day', () => {
    const slip = [
      CLOSE,
      by('2026-12-28', '3700'),
      by('2026-12-31', '360', { at: at('2026-12-31', '18:00') }),
      by('2026-12-31', '3600', { at: at('2026-12-31', '18:05') }),
    ];
    expect(early({ card: slip })).toEqual([]);
    // And so is one the pay itself was written with.
    const paid = [
      ...JOURNAL.slice(0, 2),
      by(FRIDAY, '340'),
      by(FRIDAY, '3400', { at: at(FRIDAY, '12:05') }),
    ];
    expect(early({ card: paid })).toEqual(SAID);
  });

  it('may be a Transfer recorded once the balance was written', () => {
    const late = { at: at(FRIDAY, '12:10'), byHand: false };
    const savings = [{ ...CLOSE, amount: m('5000') }, by(FRIDAY, '2300', late)];
    const card = [...JOURNAL, by(FRIDAY, '6100', late)];
    expect(early({ card, savings })).toEqual([]);
    // With the balance put right after it, on that day or on the next one.
    const again = (on: IsoDate) => [...card, by(on, '3400', { at: at(on, '12:20') })];
    expect(early({ card: again(FRIDAY), savings })).toEqual([]);
    expect(early({ card: again('2027-01-02'), savings }, { today: '2027-01-02' })).toEqual([]);
  });

  it('is counted from what a Transfer has left there', () => {
    const moved = { byHand: false };
    const card = [
      ...JOURNAL.slice(0, 2),
      by('2026-12-30', '1700', moved),
      by(FRIDAY, '4400', { at: at(FRIDAY) }),
    ];
    const savings = [{ ...CLOSE, amount: m('5000') }, by('2026-12-30', '4000', moved)];
    expect(early({ card, savings })).toEqual(SAID);
  });

  it('may be what was moved from another Account, before or after', () => {
    const lost = (on: IsoDate) => ({
      card: JOURNAL,
      savings: [{ ...CLOSE, amount: m('5000') }, by(on, '2300')],
    });
    for (const on of ['2026-12-28', '2026-12-30', FRIDAY]) expect(early(lost(on)), on).toEqual([]);
    // Before the balance it is a rise over: that money was in it.
    expect(early(lost('2026-12-20'))).toEqual(SAID);
  });

  it('separate receipts neither explain a rise nor cause a journal read or a pay question', () => {
    const other = source({ id: 'other', payDays: [3], isPrimary: false, separate: true });
    const recorded = inflow('other', m('2700'), FRIDAY, { incomeSourceId: other.id });
    const own = source({ payDays: [3] });
    expect(early({ card: JOURNAL }, { sources: [own, other], inflows: [recorded] })).toEqual(SAID);
    const only = world({ card: JOURNAL }, { sources: [other] });
    expect(earlyPayAccounts(only)).toEqual([]);
    expect(planProgress({ ...only, today: DUE })).toMatchObject({
      kind: 'fact',
      payEarly: [],
      payDue: false,
    });
  });

  it('may be other money that is recorded', () => {
    const inflows = [inflow('gig', m('2700'), '2026-12-30', { incomeSourceId: 'gig' })];
    const over = {
      inflows,
      sources: [source({ payDays: [3] }), source({ id: 'gig', payDays: [] })],
    };
    expect(early({ card: JOURNAL }, over)).toEqual([]);
    // Unless it came after the balance, which has none of it then.
    const next = [inflow('gig', m('2700'), '2027-01-02', { incomeSourceId: 'gig' })];
    expect(early({ card: JOURNAL }, { ...over, inflows: next, today: '2027-01-02' })).toEqual(SAID);
    const gig = credited('gig', m('2700'), '2026-12-30', 'card');
    const put = by('2026-12-30', '3400', { byHand: false });
    const journal = [CLOSE, by('2026-12-28', '700'), put, by(FRIDAY, '3400')];
    expect(
      early({ card: journal }, { ...over, inflows: [{ ...gig, incomeSourceId: 'gig' }] }),
    ).toEqual([]);
  });

  it('is not looked for more than five days ahead', () => {
    const on = (day: IsoDate) => ({ card: [CLOSE, by('2026-12-20', '700'), by(day, '3400')] });
    const over = { today: '2027-01-02' };
    expect(early(on('2026-12-29'), over)).toEqual([{ source: 'salary', on: '2026-12-29' }]);
    expect(early(on('2026-12-28'), over)).toEqual([]);
    expect(early(on('2026-12-29'), { today: '2026-12-28' })).toEqual([]);
  });

  it('is not one of the balance of the close, nor of the first one written', () => {
    const sources = [source({ payDays: [13] })];
    const day = (time: string) => ({
      card: [by('2026-12-09', '700'), by(CLOSED_ON, '3400', { at: time })],
    });
    const over = {
      sources,
      today: '2026-12-11',
      snapshots: [closed({ card: m('4000') })],
    };
    expect(early(day(BEFORE), over)).toEqual([]);
    expect(early(day(AFTER), over)).toEqual([{ source: 'salary', on: CLOSED_ON }]);
    const both = [
      by('2026-12-09', '3900'),
      by(CLOSED_ON, '700', { at: BEFORE }),
      by(CLOSED_ON, '3400', { at: AFTER }),
    ];
    expect(early({ card: both }, over)).toEqual([{ source: 'salary', on: CLOSED_ON }]);
    expect(
      early({ card: [by(FRIDAY, '3400')] }, { snapshots: [closed({ card: m('7000') })] }),
    ).toEqual([]);
  });

  it('is not looked for on an archived Account', () => {
    const quiet = [CLOSE, by('2026-12-28', '3900')];
    const both = world({ card: quiet, old: JOURNAL });
    const p = (archived: boolean) =>
      planProgress({
        ...both,
        accounts: both.accounts.map((a) => (a.id === 'old' ? { ...a, archived } : a)),
        snapshots: [closed({ card: m('4000'), ...(archived ? {} : { old: m('4000') }) })],
      });
    expect(p(false)).toMatchObject({ kind: 'fact', payEarly: SAID });
    expect(p(true)).toMatchObject({ kind: 'fact', payEarly: [] });
  });

  it('is not made less by an Inflow that the Account was credited with', () => {
    // It is in the balance before: 3 700 is what is there with it, and 2 700 is over that.
    const put = by('2026-12-30', '1700', { byHand: false });
    const journal = [CLOSE, by('2026-12-28', '700'), put, by(FRIDAY, '4400')];
    const gig = { ...credited('gig', m('1000'), '2026-12-30', 'card'), incomeSourceId: 'gig' };
    const sources = [source({ payDays: [3] }), source({ id: 'gig', payDays: [] })];
    expect(early({ card: journal }, { inflows: [gig], sources })).toEqual(SAID);
  });

  it('on another Account than the usual one of the source says nothing', () => {
    const sources = [source({ payDays: [3], defaultAccountId: 'savings' })];
    const quiet = [CLOSE, by('2026-12-28', '3900')];
    expect(early({ card: JOURNAL, savings: quiet }, { sources })).toEqual([]);
    expect(early({ card: quiet, savings: JOURNAL }, { sources })).toEqual(SAID);
  });
});

describe('two sources and one rise', () => {
  const two = [source({ payDays: [3] }), source({ id: 'second', isPrimary: false, payDays: [3] })];
  it('make one pay', () => {
    expect(early({ card: JOURNAL }, { sources: two })).toEqual(SAID);
  });
  it('and make two of two', () => {
    const journal = [CLOSE, by('2026-12-28', '700'), by('2026-12-31', '3600'), by(FRIDAY, '6500')];
    const over = { sources: two, snapshots: [closed({ card: m('8000') })] };
    expect(early({ card: journal }, over)).toEqual([
      { source: 'salary', on: '2026-12-31' },
      { source: 'second', on: FRIDAY },
    ]);
  });
});

describe('what is not known', () => {
  it('names nothing without the journals, or with one of them missing', () => {
    expect(early({ card: JOURNAL }, { journals: undefined })).toEqual([]);
    const both = { card: JOURNAL, savings: [CLOSE, by('2026-12-28', '3900')] };
    expect(early(both)).toEqual(SAID);
    expect(early(both, { journals: new Map([['card', JOURNAL]]) })).toEqual([]);
  });

  it('names nothing in a currency with no rate, and keeps the figure', () => {
    const paid = source({ payDays: [3], grossAmount: m('3000', 'GEL') });
    expect(early({ card: JOURNAL }, { sources: [paid] })).toEqual([]);
    const lari = [CLOSE, by('2026-12-28', '100'), by('2026-12-30', '0')].map((b, i) => ({
      ...b,
      amount: m(i === 1 ? '100' : '0', 'GEL'),
    }));
    expect(early({ card: JOURNAL, empty: lari })).toEqual([]);
  });

  it('compares pay in one currency with a balance in another', () => {
    const paid = source({ payDays: [3], grossAmount: m('2400', 'EUR') });
    expect(early({ card: JOURNAL }, { sources: [paid] })).toEqual(SAID);
  });
});

describe('the journals that are asked for', () => {
  const asked = (
    over: Partial<PlanProgressInput> = {},
    journals: Record<string, DatedBalance[]> = { card: JOURNAL },
  ) => earlyPayAccounts(world(journals, over));

  it('are every one written since the close, once a balance is from the days before the pay', () => {
    const others = { card: JOURNAL, savings: [CLOSE, by('2026-12-12', '3900')], old: [CLOSE] };
    const old = { ...CLOSE, on: addDays(CLOSED_ON, -1) };
    expect(asked({}, { ...others, old: [old] })).toEqual(['card', 'savings']);
  });

  it('are none on an ordinary day', () => {
    expect(asked({ today: '2026-12-28' }, { card: JOURNAL.slice(0, 2) })).toEqual([]);
    expect(asked({}, { card: JOURNAL.slice(0, 2) })).toEqual([]);
    expect(asked({ inflows: [inflow('pay', m('3000'), FRIDAY)] })).toEqual([]);
    expect(asked({ sources: [] })).toEqual([]);
    expect(asked({ snapshots: [] })).toEqual([]);
  });
});

describe('the pay of today', () => {
  const due = (over: Partial<PlanProgressInput>) => {
    const p = planProgress(world({ card: [CLOSE, by('2026-12-28', '3900')] }, over));
    return p.kind === 'fact' && p.payDue;
  };
  it('is due until it is recorded, whatever the day of the balances', () => {
    expect(due({ today: DUE })).toBe(true);
    expect(due({ today: '2027-01-02' })).toBe(false);
    expect(due({ today: '2027-01-04' })).toBe(false);
    expect(due({ today: DUE, inflows: [inflow('pay', m('3000'), DUE)] })).toBe(false);
  });
  it('is due though the pay before it was recorded late, a few days ago', () => {
    const twice = { today: '2026-12-28', sources: [source({ payDays: [22, 28] })] };
    const late = inflow('late', m('1500'), '2026-12-26');
    expect(due({ ...twice, inflows: [late] })).toBe(true);
    expect(due({ ...twice, inflows: [late, inflow('pay', m('1500'), '2026-12-28')] })).toBe(false);
  });
});
