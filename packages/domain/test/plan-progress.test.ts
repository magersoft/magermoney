import { describe, expect, it } from 'vitest';
import {
  planPeriod,
  planProgress,
  type PlanProgressInput,
  type PlanWithFact,
  type PlanWithoutFact,
} from '../src/index.js';
import {
  AFTER,
  BEFORE,
  CLOSED_ON,
  TODAY,
  USD,
  account,
  asset,
  budget,
  closed,
  expense,
  inflow,
  legacy,
  m,
  source,
  tableOf,
  transfer,
} from './support/plan.js';

/**
 * 11 December to 10 January, 31 days, the 18th today. Planned 1990: the phone
 * (60, on the 15th) has been charged, the rent (1000, on the 1st) has not, and
 * food is 930, which is 30 a day. 600 has gone, exactly the pace: 60 + 18 × 30.
 */
const input = (over: Partial<PlanProgressInput> = {}): PlanProgressInput => ({
  snapshots: [closed({ card: m('2000') })],
  accounts: [account('card', m('1400'))],
  transfers: [],
  inflows: [],
  sources: [source()],
  assets: [],
  expenses: [expense('phone', m('60')), expense('rent', m('1000'), { billingDay: 1 })],
  budgets: [budget('food', m('930'))],
  table: tableOf(),
  display: USD,
  today: TODAY,
  oldAfter: 30,
  ...over,
});
const base = input();
const fact = (over: Partial<PlanProgressInput> = {}): PlanWithFact => {
  const p = planProgress(input(over));
  if (p.kind !== 'fact') throw new Error(JSON.stringify(p));
  return p;
};
const plain = (over: Partial<PlanProgressInput> = {}): PlanWithoutFact => {
  const p = planProgress(input(over));
  if (p.kind !== 'plan') throw new Error(`a ${p.kind}`);
  return p;
};
const card = (balance: string, updatedOn: string | null = TODAY) =>
  account('card', m(balance), { updatedOn });
const n = (money: { toString(): string } | null) => money && money.toString();

describe('planPeriod', () => {
  it('runs from the day after the close to the same day of the next month', () => {
    expect(planPeriod(CLOSED_ON)).toEqual({ from: '2026-12-11', to: '2027-01-10', days: 31 });
    expect(planPeriod('2027-01-31')).toEqual({ from: '2027-02-01', to: '2027-02-28', days: 28 });
  });
});

describe('planProgress with a fact', () => {
  it('sets what has gone against the plan of the period', () => {
    const p = fact();
    expect(p.period.to).toBe('2027-01-10');
    expect(p.asOf).toBe(TODAY);
    expect(n(p.plan)).toBe('1990');
    expect(n(p.outflows)).toBe('600');
    expect(n(p.ahead)).toBe('1000');
    expect(n(p.reserve)).toBe('0');
    expect(n(p.left)).toBe('390');
    expect(n(p.free)).toBe('390');
    expect(n(p.perDay)).toBe('30');
    expect(p.until).toBe('2027-01-10');
    expect(n(p.expected)).toBe('600');
    expect(p.status).toBe('ok');
    expect(p.cash).toBe('enough');
  });

  it('is near the limit once more has gone than the pace, and over it when nothing is left', () => {
    expect(fact({ accounts: [card('1399')] }).status).toBe('near');
    expect(fact({ accounts: [card('1010')] })).toMatchObject({ status: 'near' });
    const over = fact({ accounts: [card('1009')] });
    expect(over.status).toBe('over');
    expect(n(over.left)).toBe('-1');
    expect(over.perDay).toBeNull();
  });

  it('is whole on the day of the close and has one day to spend on the last one', () => {
    const first = fact({ today: CLOSED_ON, accounts: [card('2000', CLOSED_ON)] });
    expect(n(first.outflows)).toBe('0');
    expect(n(first.expected)).toBe('0');
    expect(n(first.left)).toBe('930');
    const last = fact({
      today: '2027-01-10',
      accounts: [card('3400', '2027-01-10')],
      inflows: [inflow('pay', m('3000'), '2027-01-05')],
    });
    expect(n(last.left)).toBe('390');
    expect(n(last.perDay)).toBe('390');
  });

  it('counts as of the balances, not as of today: what was due since is still ahead', () => {
    const p = fact({ accounts: [card('1900', '2026-12-14')] });
    expect(p.asOf).toBe('2026-12-14');
    expect(n(p.outflows)).toBe('100');
    expect(n(p.expected)).toBe('120');
    expect(n(p.ahead)).toBe('1060');
    expect(n(p.left)).toBe('830');
    expect(n(p.perDay)).toBe('30.74');
  });

  it('takes the oldest balance to spend from; a savings balance does not date it', () => {
    const accounts = [
      card('1400'),
      account('cash', m('0'), { updatedOn: '2026-12-20' }),
      account('deposit', m('0'), { isSpending: false, updatedOn: null }),
    ];
    expect(fact({ accounts }).asOf).toBe('2026-12-20');
  });

  it('keeps a charge that cannot have gone yet: less has gone than was due', () => {
    const p = fact({
      accounts: [card('1980')],
      expenses: [expense('phone', m('60')), expense('rent', m('1000'), { billingDay: 1 })],
    });
    expect(n(p.outflows)).toBe('20');
    expect(n(p.ahead)).toBe('1040');
    expect(n(p.left)).toBe('930');
  });

  it('spreads an expense with no day over the period, like a budget, and keeps the rest of it', () => {
    const p = fact({ expenses: [expense('club', m('310'), { billingDay: null })] });
    expect(n(p.plan)).toBe('1240');
    expect(n(p.expected)).toBe('720');
    expect(n(p.ahead)).toBe('130');
    expect(n(p.left)).toBe('510');
  });

  it('calls no month over the plan on days it cannot order', () => {
    const cash = account('cash', m('1500'), { updatedOn: '2026-12-14' });
    const at = (now: string) => ({
      snapshots: [closed({ card: m('2000'), cash: m('1500') })],
      accounts: [card(now), cash],
      expenses: [expense('rent', m('1000'), { billingDay: 20 })],
    });
    expect(plain(at('300')).why).toEqual({ code: 'mixed-days', accounts: ['cash'] });
    expect(fact(at('0')).status).toBe('over');
    expect(fact(at('1200')).status).toBe('near');
  });
});

describe('balances of different days with a charge between them', () => {
  // The rent of the 20th: the card was written down after it and lacks it, the cash before it.
  const rent = [expense('rent', m('1000'), { billingDay: 20 })];
  const old = { updatedOn: '2026-12-14' };
  const at = (cash: string, now: string, over: Partial<PlanProgressInput> = {}) => ({
    snapshots: [closed({ card: m('3000'), cash: m(cash) })],
    accounts: [card(now), account('cash', m(cash), old)],
    expenses: rent,
    budgets: [budget('food', m('1860'))],
    ...over,
  });

  it('counts it once when the older one has not enough for it', () => {
    const p = fact(at('300', '1900'));
    expect(n(p.outflows)).toBe('1100');
    expect(n(p.ahead)).toBe('0');
    expect(n(p.left)).toBe('1760');
    // 4 days of food and the rent itself.
    expect(n(p.expected)).toBe('1240');
    expect(n(p.room)).toBe('2200');
    expect(p.status).toBe('ok');
    expect(p.uneven).toEqual([]);
  });

  it('keeps it ahead, and names the older Account, when either could have paid', () => {
    const p = fact(at('3000', '1900'));
    expect(n(p.ahead)).toBe('1000');
    expect(n(p.left)).toBe('760');
    expect(p.uneven).toEqual(['cash']);
  });

  it('keeps it ahead when the newer one does not lack so much', () => {
    const p = fact(at('300', '2500'));
    expect(n(p.outflows)).toBe('500');
    expect(n(p.ahead)).toBe('1000');
    expect(p.uneven).toEqual(['cash']);
  });

  it('does not take the price of a purchase for it', () => {
    const p = fact(
      at('300', '1900', {
        assets: [asset({ acquiredOn: '2026-12-12', purchasePrice: m('1000') })],
      }),
    );
    expect(n(p.outflows)).toBe('100');
    expect(p.uneven).toEqual(['cash']);
  });

  it('allows for what an older one could pay: a credit card, or money since moved away', () => {
    const credit = account('credit', m('0'), { ...old, cardType: 'credit' });
    const over = { snapshots: [closed({ card: m('3000'), credit: m('0') })] };
    expect(fact({ ...at('0', '1950'), ...over, accounts: [card('1950'), credit] }).uneven).toEqual([
      'credit',
    ]);
    const moved = at('1200', '3000', {
      accounts: [card('3000'), account('cash', m('100'), old)],
      transfers: [transfer('cash', 'card', m('1100'), m('1100'), '2026-12-22')],
    });
    expect(n(fact(moved).outflows)).toBe('1100');
    expect(fact(moved).uneven).toEqual(['cash']);
  });

  it('has no word on what an Account in a currency without a rate lacks', () => {
    const wallet = (amount: string) => account('wallet', m(amount, 'BTC'));
    const p = plain(
      at('300', '1900', {
        snapshots: [closed({ card: m('3000'), cash: m('300'), wallet: m('1', 'BTC') })],
        accounts: [card('1900'), account('cash', m('300'), old), wallet('1')],
      }),
    );
    expect(p.why).toEqual({ code: 'no-rate', currencies: ['BTC'] });
  });

  it('does not take one loss for two charges', () => {
    // 1200 has gone from the card: enough for either of the two and not for both.
    const expenses = [...rent, expense('school', m('900'), { billingDay: 22 })];
    const p = fact(at('300', '1800', { expenses }));
    expect(n(p.outflows)).toBe('1200');
    expect(n(p.ahead)).toBe('1000');
    expect(n(p.left)).toBe('1560');
  });

  it('takes several charges once each, the latest first', () => {
    const expenses = [...rent, expense('school', m('700'), { billingDay: 22 })];
    const both = fact(at('300', '1200', { expenses }));
    expect(n(both.ahead)).toBe('0');
    const one = fact(at('300', '2200', { expenses }));
    expect(n(one.ahead)).toBe('1000');
    expect(one.uneven).toEqual(['cash']);
  });
});

describe('a charge of the very day a balance was written', () => {
  // 5000 at the close, food for 2000 and a rent of 1200: 3200 is planned.
  const at = (now: string, on = TODAY, day = 28, over: Partial<PlanProgressInput> = {}) => ({
    snapshots: [closed({ card: m('5000') })],
    accounts: [card(now, on)],
    expenses: [expense('rent', m('1200'), { billingDay: day })],
    budgets: [budget('food', m('2000'))],
    ...over,
  });

  it('is still ahead, though as much has gone: the balance may be from before it', () => {
    const p = fact(at('3500'));
    expect(n(p.outflows)).toBe('1500');
    expect(n(p.ahead)).toBe('1200');
    expect(n(p.left)).toBe('500');
    expect(n(p.free)).toBe('500');
    // Nobody can say it before tomorrow, so there is no Account to update.
    expect(p.dueToday).toBe(true);
    expect(p.uneven).toEqual([]);
    // By the plan it is due today all the same: the pace does not cry wolf.
    expect(p.expected.round().toString()).toBe('2361.29');
    expect(p.status).toBe('ok');
  });

  it('is taken from the money on the Accounts too', () => {
    const p = fact(at('1500', TODAY, 28, { snapshots: [closed({ card: m('2800') })] }));
    expect(n(p.room)).toBe('300');
    expect(p.cash).toBe('tight');
  });

  it('is surely ahead, and nothing to wonder at, when less has gone than it costs', () => {
    const p = fact(at('4000'));
    expect(n(p.ahead)).toBe('1200');
    expect(p.dueToday).toBe(false);
    expect(fact(at('4000', '2026-12-20', 20)).uneven).toEqual([]);
  });

  it('of an earlier day is settled by a newer balance, and the Account is named', () => {
    const p = fact(at('3500', '2026-12-20', 20));
    expect(n(p.ahead)).toBe('1200');
    expect(p.uneven).toEqual(['card']);
    expect(p.dueToday).toBe(false);
    expect(n(fact(at('3500', '2026-12-21', 20)).ahead)).toBe('0');
  });

  it('has gone when that balance could not have paid and a newer one lacks it', () => {
    const cash = account('cash', m('300'), { updatedOn: '2026-12-20' });
    const p = fact(
      at('3500', TODAY, 20, {
        snapshots: [closed({ card: m('5000'), cash: m('300') })],
        accounts: [card('3500'), cash],
      }),
    );
    expect(n(p.ahead)).toBe('0');
    expect(n(p.left)).toBe('1700');
    expect(p.uneven).toEqual([]);
    // Once in the pace as well: ten days of food and the rent.
    expect(p.expected.round().toString()).toBe('1845.16');
  });

  it('is not told by what an Account lacks that was written down on that very day', () => {
    // Too poor for the rent by then, and as much has gone from it: before the rent or with it.
    const poor = account('cash', m('300'), { updatedOn: '2026-12-20' });
    const p = fact(
      at('5000', TODAY, 20, {
        snapshots: [closed({ card: m('5000'), cash: m('1500') })],
        accounts: [card('5000'), poor],
      }),
    );
    expect(n(p.outflows)).toBe('1200');
    expect(n(p.ahead)).toBe('1200');
    expect(p.uneven).toEqual(['cash']);
  });

  it('leaves no fact when the plan is exceeded only with it', () => {
    expect(plain(at('2500')).why).toEqual({ code: 'mixed-days', accounts: [] });
    expect(plain(at('2500', '2026-12-20', 20)).why).toEqual({
      code: 'mixed-days',
      accounts: ['card'],
    });
    expect(fact(at('1500')).status).toBe('over');
  });
});

describe('a charge of the day after the close, with the balances of the close', () => {
  it('is ahead, though as much has gone since on the day of the close itself', () => {
    const p = fact({
      today: '2026-12-11',
      accounts: [account('card', m('1900'), { updatedOn: CLOSED_ON, updatedAt: AFTER })],
      expenses: [expense('gym', m('50'), { billingDay: 11 })],
    });
    expect(n(p.outflows)).toBe('100');
    expect(n(p.ahead)).toBe('50');
    expect(n(p.left)).toBe('830');
  });
});

describe('a pay day that is today', () => {
  const today = (over: Partial<PlanProgressInput> = {}) =>
    fact({ sources: [source({ payDays: [28] })], ...over }).payToday;

  it('is named while nothing is recorded and a balance written today may hold the money', () => {
    expect(today()).toEqual(['salary']);
    expect(today({ sources: [source()] })).toEqual([]);
    const gig = source({ id: 'gig', isPrimary: false, payDays: [28] });
    expect(today({ sources: [source(), gig] })).toEqual(['gig']);
  });

  it('is not when no balance that could hold it is from today', () => {
    expect(today({ accounts: [card('1400', '2026-12-27')] })).toEqual([]);
    const pay = account('pay', m('0'), { isSpending: false, updatedOn: '2026-12-20' });
    const sources = [source({ payDays: [28], defaultAccountId: 'pay' })];
    expect(today({ accounts: [card('1400'), pay], sources })).toEqual([]);
    expect(today({ accounts: [card('1400'), { ...pay, updatedOn: TODAY }], sources })).toEqual([
      'salary',
    ]);
  });

  it('is not once the pay is recorded, or something that may be it', () => {
    const last = inflow('last', m('3000'), '2026-11-28');
    const rich = [card('4400')];
    const paid = inflow('pay', m('3000'), TODAY);
    expect(today({ accounts: rich, inflows: [last, paid] })).toEqual([]);
    const like = inflow('like', m('400'), '2026-12-18');
    expect(today({ accounts: [card('1800')], inflows: [last, like] })).toEqual([]);
  });

  it('that is also the day of the close counts the balances written after it alone', () => {
    const at = (updatedAt: string) =>
      today({
        today: CLOSED_ON,
        accounts: [account('card', m('1900'), { updatedOn: CLOSED_ON, updatedAt })],
        sources: [source({ payDays: [10] })],
      });
    expect(at(AFTER)).toEqual(['salary']);
    expect(at(BEFORE)).toEqual([]);
  });
});

describe('the day the pace is for', () => {
  it('is the one of the balances, never one before the close', () => {
    expect(fact().expectedOn).toBe(TODAY);
    const p = fact({ accounts: [card('1880', '2026-12-12')] });
    expect(p.expectedOn).toBe('2026-12-12');
    // Two days of food by then, and the state goes by them, not by the eighteenth day.
    expect(n(p.expected)).toBe('60');
    expect(p.status).toBe('near');
    expect(fact({ accounts: [card('1940', '2026-12-12')] }).status).toBe('ok');
    expect(fact({ accounts: [card('2000', '2026-12-05')] }).expectedOn).toBe(CLOSED_ON);
  });
});

describe('a yearly payment', () => {
  const insurance = expense('insurance', m('1200'), {
    period: 'yearly',
    billingMonth: 12,
    billingDay: 20,
  });
  const yearly = (over = {}) => ({ expenses: [{ ...insurance, ...over }] });

  it('charged in this period is planned in full, so it does not break the month', () => {
    const p = fact({ ...yearly(), accounts: [card('260')] });
    expect(n(p.outflows)).toBe('1740');
    expect(n(p.plan)).toBe('2130');
    expect(n(p.yearlyDue)).toBe('1200');
    expect(n(p.reserve)).toBe('0');
    expect(n(p.left)).toBe('390');
    expect(p.status).toBe('ok');
  });

  it('charged in another month is put aside a twelfth at a time and is not free', () => {
    const p = fact(yearly({ billingMonth: 6 }));
    expect(n(p.plan)).toBe('1030');
    expect(n(p.reserve)).toBe('100');
    expect(n(p.yearlyDue)).toBe('0');
    expect(n(p.left)).toBe('330');
  });

  it('with no day is only ever put aside', () => {
    expect(n(fact(yearly({ billingMonth: null })).reserve)).toBe('100');
    expect(n(fact(yearly({ billingDay: null })).reserve)).toBe('100');
  });
});

describe('the plan of the Plan screen', () => {
  it('stands beside the one of the period, which counts charges by their days', () => {
    expect(n(fact().usual)).toBe('1990');
    const begun = expense('net', m('400'), { billingDay: 15, activeFrom: '2026-12-20' });
    const p = fact({ expenses: [...base.expenses, begun] });
    expect(n(p.plan)).toBe('1990');
    expect(n(p.usual)).toBe('2390');
  });
});

describe('a plan changed in the middle of the period', () => {
  it('an edited limit moves what is free by the same amount and nothing that has gone', () => {
    const p = fact({ budgets: [budget('food', m('1030'))] });
    expect(n(p.left)).toBe('490');
    expect(n(p.outflows)).toBe('600');
  });

  it('counts a budget by the one rule of the plan: whole while active today, not at all after', () => {
    const budgets = [
      budget('food', m('930'), { activeFrom: '2026-12-20' }),
      budget('taxi', m('100'), { activeTo: '2026-12-19' }),
      budget('gifts', m('100'), { activeFrom: '2026-12-29' }),
    ];
    expect(n(fact({ budgets }).plan)).toBe('1990');
  });

  it('counts a charge by its own day: kept after the expense ended, absent before it began', () => {
    const p = fact({
      expenses: [
        expense('old rent', m('1000'), { billingDay: 15, activeTo: '2026-12-16' }),
        expense('new rent', m('1100'), { billingDay: 15, activeFrom: '2026-12-17' }),
        expense('ends', m('50'), { billingDay: 5, activeTo: '2027-01-01' }),
        expense('gone, no day', m('70'), { billingDay: null, activeTo: '2026-12-16' }),
        expense('gone, yearly', m('120'), {
          period: 'yearly',
          billingMonth: 6,
          activeTo: '2026-12-16',
        }),
      ],
    });
    expect(n(p.plan)).toBe('1930');
  });
});

describe('the money there is', () => {
  it('holds «free» down to what the spending Accounts have over the charges before the pay day', () => {
    // 200 went to a deposit without a word of it, and the salary comes on 5 January.
    const p = fact({
      snapshots: [closed({ card: m('1800') })],
      accounts: [card('1200')],
    });
    expect(n(p.left)).toBe('390');
    expect(n(p.room)).toBe('200');
    expect(n(p.free)).toBe('200');
    expect(p.until).toBe('2027-01-04');
    expect(n(p.perDay)).toBe('28.57');
    expect(p.cash).toBe('tight');
    expect(p.status).toBe('ok');
  });

  it('says there is not enough for the charges themselves', () => {
    const p = fact({ snapshots: [closed({ card: m('1500') })], accounts: [card('900')] });
    expect(n(p.room)).toBe('-100');
    expect(n(p.free)).toBe('-100');
    expect(p.cash).toBe('short');
    expect(p.perDay).toBeNull();
  });

  it('never spends per day faster than the plan allows, however soon the pay day is', () => {
    const p = fact({
      snapshots: [closed({ card: m('980') })],
      accounts: [card('380')],
      sources: [source({ payDays: [30] })],
    });
    expect(n(p.free)).toBe('380');
    expect(n(p.perDay)).toBe('30');
  });

  it('waits for the pay day after the one already paid, and to the end with none', () => {
    const early = [inflow('pay', m('3000'), '2026-12-28')];
    const paid = fact({
      sources: [source({ payDays: [30] })],
      inflows: early,
      accounts: [card('4400')],
    });
    expect(n(paid.room)).toBe('3340');
    expect(n(fact({ sources: [] }).room)).toBe('400');
    expect(
      fact({
        snapshots: [closed({ card: m('1800') })],
        accounts: [card('1200')],
        sources: [source({ isPrimary: false })],
      }).until,
    ).toBe('2027-01-04');
    expect(
      fact({
        snapshots: [closed({ card: m('1800') })],
        accounts: [card('1200')],
        sources: [source({ isPrimary: false, paidThrough: '2027-01-05' })],
      }).until,
    ).toBe('2027-02-04');
    expect(n(fact({ sources: [source({ payDays: [] })] }).room)).toBe('400');
  });

  it('on a pay day whose money the balances cannot hold yet, asks only for what is due before it', () => {
    const p = fact({
      accounts: [card('1410', '2026-12-27')],
      sources: [source({ payDays: [28] })],
    });
    expect(n(p.room)).toBe('1410');
    const other = account('pay', m('0'), { isSpending: false, updatedOn: '2026-12-20' });
    const today = fact({
      accounts: [card('1400'), other],
      sources: [source({ payDays: [28], defaultAccountId: 'pay' })],
      expenses: [expense('club', m('310'), { billingDay: null })],
    });
    expect(n(today.room)).toBe('1400');
  });

  it('on the pay day itself has to last the day out, and never names a day that is over', () => {
    const p = fact({
      snapshots: [closed({ card: m('500') })],
      accounts: [card('300', '2026-12-27')],
      sources: [source({ payDays: [28] })],
      expenses: [expense('club', m('50'), { billingDay: 28 })],
    });
    expect(n(p.room)).toBe('250');
    expect(n(p.free)).toBe('250');
    expect(p.until).toBe(TODAY);
    expect(n(p.perDay)).toBe('52.14');
  });

  it('is told nothing by the pay day of today, whose money may still come', () => {
    const p = fact({ sources: [source({ payDays: [28] })] });
    expect(n(p.outflows)).toBe('600');
    expect(p.until).toBe('2027-01-10');
  });

  it('is less what was due and has not gone through', () => {
    // The rent of the 15th is due, and 20 has gone: the money for it is on the card and is not free.
    const p = fact({
      snapshots: [closed({ card: m('1100') })],
      accounts: [card('1080')],
      expenses: [expense('rent', m('1000'), { billingDay: 15 })],
    });
    expect(n(p.room)).toBe('100');
    expect(n(p.free)).toBe('100');
  });

  it('looks past the end of the period when the pay day is after it', () => {
    const today = '2027-01-10';
    const p = fact({
      today,
      accounts: [card('1100', today)],
      snapshots: [closed({ card: m('0') })],
      inflows: [inflow('pay', m('2700'), '2027-01-05')],
    });
    expect(n(p.left)).toBe('390');
    // The phone on the 15th and the rent on 1 February come before the pay of the 5th.
    expect(n(p.room)).toBe('40');
    expect(p.until).toBe('2027-02-04');
    expect(n(p.perDay)).toBe('1.6');
  });

  it('counts what is still to come of an expense with no day', () => {
    const p = fact({ expenses: [expense('club', m('310'), { billingDay: null })] });
    expect(n(p.room)).toBe('1330');
  });

  it('is not known without an Account to spend from; then every balance dates the figures', () => {
    const accounts = [
      account('a', m('1400'), { isSpending: false }),
      account('b', m('0'), { isSpending: false, updatedOn: '2026-12-26' }),
    ];
    const p = fact({ accounts });
    expect(p.asOf).toBe('2026-12-26');
    expect(p.room).toBeNull();
    expect(p.cash).toBeNull();
    expect(n(p.free)).toBe(n(p.left));
  });
});

describe('planProgress without a fact', () => {
  it('names the plan and never what is left of it', () => {
    const p = plain({
      accounts: [card('1400', '2026-11-28')],
      expenses: [
        ...base.expenses,
        expense('insurance', m('1200'), { period: 'yearly', billingMonth: 6 }),
      ],
    });
    expect(p.why).toEqual({ code: 'old-balances', accounts: ['card'] });
    expect(n(p.plan)).toBe('2090');
    expect(n(p.charges)).toBe('1160');
    expect(n(p.free)).toBe('930');
    expect(p).not.toHaveProperty('outflows');
    expect(p.unconvertible).toEqual([]);
  });

  it('a balance is old from the day the app calls it old, or when nobody wrote it', () => {
    expect(fact({ accounts: [card('2000', '2026-11-29')] }).asOf).toBe('2026-11-29');
    expect(plain({ accounts: [card('2000', null)] }).why.code).toBe('old-balances');
    expect(plain({ accounts: [] }).why).toEqual({ code: 'old-balances', accounts: [] });
  });

  it('no month closed in the app: nothing to count from, and the month that can be closed', () => {
    const none = plain({ snapshots: [] });
    expect(none.why).toEqual({ code: 'no-close' });
    expect(none.closable).toEqual({ year: 2026, month: 11 });
    expect(none.upcoming).toBeNull();
    const sheet = plain({ snapshots: [legacy()] });
    expect(sheet.why).toEqual({ code: 'no-close' });
    expect(sheet.closable).toBeNull();
    expect(sheet.upcoming).toEqual({ month: { year: 2026, month: 12 }, from: '2027-01-01' });
  });

  it('a close that was missed: more than a month has gone against the plan of one', () => {
    const today = '2027-01-11';
    const p = plain({ today, accounts: [card('1000', today)] });
    expect(p.why).toEqual({ code: 'late-close' });
    expect(p.closable).toEqual({ year: 2026, month: 12 });
  });

  it('passes on why nobody can say what has gone', () => {
    expect(plain({ accounts: [card('2100')] }).why).toEqual({ code: 'more-money', inflows: [] });
  });

  it('a currency without a rate in the plan or on a spending Account', () => {
    const btc = m('0.1', 'BTC');
    const budgets = [...base.budgets, budget('coins', btc)];
    const p = plain({ budgets, expenses: [...base.expenses, expense('node', btc)] });
    expect(p.why).toEqual({ code: 'no-rate', currencies: ['BTC'] });
    expect(p.unconvertible.map((u) => u.id)).toEqual(['node', 'coins']);
    const wallet = (amount: string) => account('wallet', m(amount, 'BTC'));
    const snapshots = [closed({ card: m('2000'), wallet: m('1', 'BTC') })];
    expect(plain({ snapshots, accounts: [card('1400'), wallet('1')] }).why.code).toBe('no-rate');
    expect(fact({ accounts: [card('1400'), wallet('0')] }).cash).toBe('enough');
  });

  it('nothing is planned: there is nothing to set a fact against', () => {
    expect(planProgress(input({ expenses: [], budgets: [] }))).toEqual({ kind: 'no-plan' });
    const ended = [budget('food', m('930'), { activeTo: '2026-12-01' })];
    expect(planProgress(input({ expenses: [], budgets: ended }))).toEqual({ kind: 'no-plan' });
  });
});
