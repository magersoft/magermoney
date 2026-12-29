import { describe, expect, it } from 'vitest';
import { outflowsToDate, type Money, type OutflowsInput } from '../src/index.js';
import {
  AFTER,
  BEFORE,
  TODAY,
  USD,
  account,
  asset,
  closed,
  credited,
  inflow,
  m,
  source,
  tableOf,
  transfer,
} from './support/plan.js';

const run = (over: Partial<OutflowsInput>) => {
  const r = outflowsToDate({
    previous: closed({ card: m('2000') }),
    accounts: [account('card', m('1400'))],
    transfers: [],
    inflows: [],
    sources: [],
    assets: [],
    table: tableOf(),
    display: USD,
    today: TODAY,
    ...over,
  });
  return r.isOk() ? r.value.toString() : r.error;
};
const savings = (balance = m('5000'), updatedOn: string | null = TODAY) =>
  account('savings', balance, { isSpending: false, updatedOn });

describe('outflowsToDate', () => {
  it('is what left the Accounts since the close', () => {
    expect(run({})).toBe('600');
  });

  it('less than a cent more than was recorded is nothing, not a minus zero', () => {
    const previous = closed({ rub: m('0', 'RUB') });
    expect(run({ previous, accounts: [account('rub', m('0.1', 'RUB'))] })).toBe('0');
  });

  it('is zero right after the close', () => {
    expect(run({ accounts: [account('card', m('2000'))] })).toBe('0');
  });

  describe('a Transfer between own Accounts', () => {
    const previous = closed({ card: m('2000'), savings: m('5000') });

    it('is not spending; its fee is', () => {
      expect(
        run({
          previous,
          accounts: [account('card', m('900')), savings(m('5490'))],
          transfers: [transfer('card', 'savings', m('500'), m('490'))],
        }),
      ).toBe('610');
    });

    it('into another currency leaves neither the spread nor a later move of the rate', () => {
      const input = {
        previous: closed({ card: m('2000'), euro: m('100', 'EUR') }),
        accounts: [account('card', m('1000')), account('euro', m('880', 'EUR'))],
        transfers: [transfer('card', 'euro', m('1000'), m('780', 'EUR'))],
      };
      expect(run(input)).toBe('0');
      expect(run({ ...input, table: tableOf('1.60') })).toBe('0');
    });

    it('to an Account opened since is not lost, and money the new Account already had is not a gain', () => {
      const transfers = [transfer('card', 'new', m('500'))];
      const card = account('card', m('900'));
      expect(run({ accounts: [card, account('new', m('500'))], transfers })).toBe('600');
      expect(run({ accounts: [card, account('new', m('700'))], transfers })).toBe('600');
      expect(run({ accounts: [card, account('new', m('450'))], transfers })).toBe('650');
    });

    it('nobody recorded reads as spending until the other balance is written down', () => {
      expect(run({ previous, accounts: [account('card', m('900')), savings()] })).toBe('1100');
      expect(run({ previous, accounts: [account('card', m('900')), savings(m('5500'))] })).toBe(
        '600',
      );
    });
  });

  describe('an Inflow', () => {
    it('credited to an Account counts by what landed there, whatever the rate has done since', () => {
      const input = {
        previous: closed({ rub: m('0', 'RUB') }),
        accounts: [account('rub', m('100000', 'RUB'))],
        inflows: [credited('i', m('1300'), '2026-12-20', 'rub', m('100000', 'RUB'))],
      };
      expect(run(input)).toBe('0');
      expect(run({ ...input, table: tableOf('1.25', '0.01') })).toBe('0');
    });

    it('credited in the currency of the Account may leave out what landed', () => {
      const plain = { ...credited('i', m('1000'), '2026-12-20', 'card'), creditedAmount: null };
      expect(run({ accounts: [account('card', m('2400'))], inflows: [plain] })).toBe('600');
    });

    it('credited to an Account opened since is not money the Account already had', () => {
      expect(
        run({
          accounts: [account('card', m('1400')), account('new', m('900'))],
          inflows: [credited('i', m('1000'), '2026-12-20', 'new')],
        }),
      ).toBe('700');
    });

    it('without an Account is in the balances written on its day or later', () => {
      expect(
        run({
          accounts: [account('card', m('4400'), { updatedOn: '2026-12-20' })],
          inflows: [inflow('i', m('3000'), '2026-12-20')],
        }),
      ).toBe('600');
    });

    it('received after every balance was written is not in them, so it is left out', () => {
      expect(
        run({
          accounts: [account('card', m('1400'), { updatedOn: '2026-12-19' })],
          inflows: [inflow('i', m('3000'), '2026-12-20')],
        }),
      ).toBe('600');
    });

    it('between balances of different days cannot be placed, unless its source names the Account', () => {
      const input = {
        previous: closed({ card: m('2000'), savings: m('5000') }),
        accounts: [account('card', m('4400')), savings(m('5000'), '2026-12-12')],
        inflows: [inflow('i', m('3000'), '2026-12-20')],
      };
      expect(run(input)).toEqual({
        code: 'unplaced',
        inflows: ['i'],
        assets: [],
        accounts: ['savings'],
      });
      const paid = (defaultAccountId: string) => [source({ payDays: [], defaultAccountId })];
      expect(run({ ...input, sources: paid('card') })).toBe('600');
      expect(
        run({
          ...input,
          accounts: [account('card', m('1400')), input.accounts[1]!],
          sources: paid('savings'),
        }),
      ).toBe('600');
      expect(run({ ...input, sources: paid('archived-long-ago') })).toMatchObject({
        code: 'unplaced',
      });
    });

    it('from before the close, or dated after today, belongs to another period', () => {
      expect(
        run({
          inflows: [
            inflow('before', m('3000'), '2026-12-09'),
            inflow('after', m('3000'), '2026-12-29'),
          ],
        }),
      ).toBe('600');
    });

    it('not recorded yet is no fact: its pay day has passed and the balances may hold it', () => {
      const sources = [source({ payDays: [20] })];
      const accounts = [account('card', m('1000'))];
      expect(run({ accounts, sources })).toEqual({
        code: 'missing-inflow',
        sources: ['salary'],
        inflows: [],
      });
      expect(
        run({
          accounts,
          sources: [source({ payDays: [20], defaultAccountId: 'card' })],
          inflows: [credited('i', m('3000'), '2026-12-18', 'card')],
        }),
      ).toBe('4000');
    });

    it('not recorded yet does not matter while every balance is older than the pay day', () => {
      expect(
        run({
          accounts: [account('card', m('1400'), { updatedOn: '2026-12-19' })],
          sources: [source({ payDays: [20] })],
        }),
      ).toBe('600');
    });

    it('paid early, before the close, counts for a pay day after it', () => {
      expect(
        run({
          sources: [source({ payDays: [12] })],
          inflows: [inflow('early', m('3000'), '2026-12-09')],
        }),
      ).toBe('600');
    });

    it('from a source with no pay days shows itself only when there is more money than was recorded', () => {
      expect(run({ accounts: [account('card', m('2500'))] })).toEqual({
        code: 'more-money',
        inflows: [],
      });
    });
  });

  describe('balances and rates', () => {
    it('several currencies are counted each in its own and converted once, at the rates of today', () => {
      const input = {
        previous: closed({ card: m('2000'), euro: m('1000', 'EUR'), rub: m('50000', 'RUB') }),
        accounts: [
          account('card', m('1900')),
          account('euro', m('900', 'EUR')),
          account('rub', m('30000', 'RUB')),
        ],
      };
      expect(run(input)).toBe('475');
      expect(run({ ...input, accounts: input.accounts.toReversed() })).toBe('475');
    });

    it('a rate that moved while nothing was spent is no spending', () => {
      const input = {
        previous: closed({ euro: m('10000', 'EUR') }),
        accounts: [account('euro', m('10000', 'EUR'))],
      };
      expect(run({ ...input, table: tableOf('1.05') })).toBe('0');
      expect(run({ ...input, table: tableOf('1.45') })).toBe('0');
    });

    it('a currency without a rate is no fact once money in it has moved', () => {
      const previous = closed({ card: m('2000'), btc: m('1', 'BTC') });
      const card = account('card', m('1400'));
      expect(run({ previous, accounts: [card, account('btc', m('1', 'BTC'))] })).toBe('600');
      expect(run({ previous, accounts: [card, account('btc', m('0.5', 'BTC'))] })).toEqual({
        code: 'no-rate',
        currencies: ['BTC'],
      });
    });

    it('an Account archived empty changes nothing; archived with money, nobody knows where it went', () => {
      const previous = closed({ card: m('2000'), old: m('300') });
      const old = (balance: string) => account('old', m(balance), { archived: true });
      const card = account('card', m('1700'));
      expect(
        run({
          previous,
          accounts: [card, old('0')],
          transfers: [transfer('old', 'card', m('300'))],
        }),
      ).toBe('600');
      expect(run({ previous, accounts: [card, old('300')] })).toEqual({
        code: 'archived-money',
        accounts: ['old'],
      });
    });

    it('an Account archived before the close is none of this period', () => {
      expect(
        run({
          accounts: [account('card', m('1400')), account('older', m('70'), { archived: true })],
        }),
      ).toBe('600');
    });
  });

  describe('an Asset', () => {
    const accounts = [account('card', m('1400')), savings(m('1000'))];
    const previous = closed({ card: m('2000'), savings: m('10000') });

    it('bought in the period is not spending: the money became a thing', () => {
      expect(run({ previous, accounts, assets: [asset()] })).toBe('600');
      expect(run({ previous, accounts })).toBe('9600');
    });

    it('valued anew, or bought in another period, changes nothing', () => {
      const assets = [
        asset({ acquiredOn: null, value: m('50000'), valuedOn: TODAY }),
        asset({ acquiredOn: '2026-12-09' }),
        asset({ acquiredOn: '2026-12-29' }),
        asset({ acquiredOn: '2026-12-29', purchasePrice: null }),
      ];
      expect(run({ assets })).toBe('600');
    });

    it('bought for a price nobody wrote down is no fact', () => {
      expect(run({ previous, accounts, assets: [asset({ purchasePrice: null })] })).toEqual({
        code: 'asset-price',
        assets: ['car'],
      });
    });

    it('bought after every balance was written is not in them; between them it cannot be placed', () => {
      const early = { updatedOn: '2026-12-14' };
      expect(run({ accounts: [account('card', m('1400'), early)], assets: [asset()] })).toBe('600');
      expect(
        run({
          previous,
          accounts: [accounts[0]!, savings(m('1000'), '2026-12-14')],
          assets: [asset()],
        }),
      ).toEqual({ code: 'unplaced', inflows: [], assets: ['car'], accounts: ['savings'] });
    });
  });

  describe('on the day of the close', () => {
    const on = '2026-12-10';
    const at = (createdAt: string) => ({ createdAt });
    const salary = (createdAt?: string) => ({
      ...credited('pay', m('3000'), on, 'card'),
      createdAt,
    });

    it('an Inflow credited after the close is money of this period, so it hides no spending', () => {
      const inflows = [salary(AFTER)];
      expect(run({ accounts: [account('card', m('2000'))], inflows })).toBe('3000');
      expect(run({ accounts: [account('card', m('4400'))], inflows })).toBe('600');
      expect(run({ accounts: [account('card', m('5000'))], inflows })).toBe('0');
    });

    it('an Inflow recorded before the close was in the balances of it', () => {
      expect(run({ inflows: [salary(BEFORE)] })).toBe('600');
      const loose = { ...inflow('pay', m('3000'), on), ...at(BEFORE) };
      expect(run({ inflows: [loose] })).toBe('600');
    });

    it('a credit counts from the moment it was written, whatever day it is dated', () => {
      const late = { ...credited('pay', m('3000'), '2026-12-08', 'card'), ...at(AFTER) };
      expect(run({ accounts: [account('card', m('4400'))], inflows: [late] })).toBe('600');
    });

    it('an Inflow without an Account is in the balances written after the close, and only in them', () => {
      const loose = { ...inflow('pay', m('3000'), on), ...at(AFTER) };
      const later = [account('card', m('4400'))];
      const evening = [
        account('card', m('4400'), { updatedOn: on, updatedAt: '2026-12-10T19:00:00.000Z' }),
      ];
      const morning = [account('card', m('2000'), { updatedOn: on, updatedAt: BEFORE })];
      expect(run({ accounts: later, inflows: [loose] })).toBe('600');
      expect(run({ accounts: evening, inflows: [loose] })).toBe('600');
      expect(run({ accounts: morning, inflows: [loose] })).toBe('0');
    });

    it('a Transfer follows the same order', () => {
      const previous = closed({ card: m('2000'), savings: m('5000') });
      const moved = (createdAt: string) => [
        transfer('card', 'savings', m('500'), m('500'), on, createdAt),
      ];
      expect(
        run({
          previous,
          accounts: [account('card', m('900')), savings(m('5500'))],
          transfers: moved(AFTER),
        }),
      ).toBe('600');
      expect(
        run({
          previous,
          accounts: [account('card', m('1400')), savings()],
          transfers: moved(BEFORE),
        }),
      ).toBe('600');
      const cross = {
        previous: closed({ card: m('2000'), euro: m('0', 'EUR') }),
        accounts: [account('card', m('1000')), account('euro', m('780', 'EUR'))],
        transfers: [transfer('card', 'euro', m('1000'), m('780', 'EUR'), on, AFTER)],
      };
      expect(run(cross)).toBe('0');
    });

    it('a purchase of that day was made before the close, whenever it was written down', () => {
      const previous = closed({ card: m('12000') });
      const accounts = [account('card', m('2400'))];
      const car = (over: object) => [asset({ acquiredOn: on, ...over })];
      // The balances of the close lack its price already, so all that went since is spending.
      for (const over of [
        { createdAt: AFTER },
        { createdAt: BEFORE },
        {},
        { createdAt: AFTER, purchasePrice: null },
      ])
        expect(run({ previous, accounts, assets: car(over) })).toBe('9600');
      const next = [asset({ acquiredOn: '2026-12-11', createdAt: AFTER })];
      expect(run({ previous, accounts, assets: next })).toBe('600');
    });

    it('is no fact while nobody can say which came first', () => {
      const unknown = { code: 'no-order' };
      expect(run({ inflows: [salary()] })).toEqual(unknown);
      expect(run({ transfers: [transfer('card', 'x', m('5'), m('5'), on)] })).toEqual(unknown);
      const previous = closed({ card: m('2000') }, { takenAt: null });
      expect(run({ previous, inflows: [salary(AFTER)] })).toEqual(unknown);
      const old = account('new', m('-500'), { first: undefined });
      expect(run({ accounts: [account('card', m('1400')), old] })).toEqual(unknown);
    });

    it('more money than recorded names the Inflows it may be, which are recorded already', () => {
      const extra = [account('card', m('4400'))];
      const near = { ...inflow('near', m('3000'), '2026-12-08'), ...at(BEFORE) };
      const far = { ...inflow('far', m('3000'), '2026-11-20'), ...at('2026-11-20T09:00:00.000Z') };
      const told = { ...inflow('told', m('3000'), '2026-11-20'), ...at(AFTER) };
      const counted = inflow('counted', m('100'), '2026-12-20');
      expect(run({ accounts: extra, inflows: [near, far, told, counted] })).toEqual({
        code: 'more-money',
        inflows: ['near', 'told'],
      });
      const unheld = inflow('unheld', m('3000'), '2026-12-20');
      expect(
        run({
          accounts: [account('card', m('4400'), { updatedOn: '2026-12-19' })],
          inflows: [unheld],
        }),
      ).toEqual({ code: 'more-money', inflows: ['unheld'] });
    });
  });

  describe('an Account opened since the close', () => {
    const card = account('card', m('2000'));
    const opened = (balance: Money, first: Money | null, at = '2026-12-15T09:00:00.000Z') =>
      account('new', balance, { first: first && { amount: first, at } });

    it('comes with its first balance, a debt too, and what goes after it is spending', () => {
      expect(run({ accounts: [card, opened(m('-1500'), m('-1500'))] })).toBe('0');
      expect(run({ accounts: [card, opened(m('-1700'), m('-1500'))] })).toBe('200');
      expect(run({ accounts: [card, opened(m('400'), m('1000'))] })).toBe('600');
    });

    it('with money moved in before its first balance is not credited with that money twice', () => {
      const into = [
        transfer('card', 'new', m('500'), m('500'), '2026-12-14', '2026-12-14T09:00:00.000Z'),
      ];
      const paid = account('card', m('1500'));
      expect(run({ accounts: [paid, opened(m('480'), m('480'))], transfers: into })).toBe('20');
      expect(run({ accounts: [paid, opened(m('700'), m('700'))], transfers: into })).toBe('0');
      const pay = {
        ...credited('pay', m('500'), '2026-12-14', 'new'),
        createdAt: '2026-12-14T09:00:00.000Z',
      };
      expect(run({ accounts: [card, opened(m('480'), m('480'))], inflows: [pay] })).toBe('20');
      const after = [{ ...into[0]!, createdAt: '2026-12-16T09:00:00.000Z' }];
      expect(run({ accounts: [paid, opened(m('600'), m('100'))], transfers: after })).toBe('0');
    });

    it('that nobody wrote a balance for has only what the records put on it', () => {
      const into = [transfer('card', 'new', m('500'))];
      expect(
        run({ accounts: [account('card', m('1500')), opened(m('500'), null)], transfers: into }),
      ).toBe('0');
    });

    it('is told from one brought back from the archive, which keeps what is on it', () => {
      const old = '2026-03-01T09:00:00.000Z';
      const back = (balance: string, updatedAt: string) =>
        account('back', m(balance), { first: { amount: m('70'), at: old }, updatedAt });
      expect(run({ accounts: [card, back('-500', old)] })).toBe('0');
      expect(run({ accounts: [card, back('900', AFTER)] })).toBe('0');
      expect(run({ accounts: [card, back('-500', AFTER)] })).toBe('500');
    });
  });

  describe('a pay day', () => {
    const accounts = [account('card', m('1400'))];

    it('is missed from the next day on: today its money may still come', () => {
      expect(run({ accounts, sources: [source({ payDays: [28] })] })).toBe('600');
      expect(run({ accounts, sources: [source({ payDays: [27] })] })).toMatchObject({
        code: 'missing-inflow',
      });
    });

    it('stops asking for a marked day without adding a receipt to spending', () => {
      const sources = [source({ payDays: [27], paidThrough: '2026-12-27' })];
      expect(run({ accounts, sources })).toBe('600');
    });

    it('is met by pay that came long before it, when it is about as much', () => {
      const early = (amount: string, code = 'USD', on = '2026-12-14') => [
        inflow('last', m('3000'), '2026-11-22'),
        inflow('early', m(amount, code), on),
      ];
      const sources = [source({ payDays: [22] })];
      const rich = [account('card', m('4400'))];
      expect(run({ accounts: rich, sources, inflows: early('2900') })).toBe('500');
      // A bonus or another currency may be the pay or not: it is named and not counted for it.
      const unsure = { code: 'missing-inflow', sources: ['salary'], inflows: ['early'] };
      expect(run({ accounts: rich, sources, inflows: early('400') })).toEqual(unsure);
      expect(run({ accounts: rich, sources, inflows: early('2900', 'EUR') })).toEqual(unsure);
      // It may as well be last month's, late, when that one is not on record.
      expect(run({ accounts: rich, sources, inflows: early('2900').slice(1) })).toEqual(unsure);
    });

    it('that is the first of its source looks two weeks back for pay that came early', () => {
      const sources = [source({ payDays: [27], activeFrom: '2026-12-11' })];
      const rich = [account('card', m('4400'))];
      const came = (on: string) => ({
        sources,
        accounts: rich,
        inflows: [inflow('early', m('3000'), on)],
      });
      expect(run(came('2026-12-14'))).toBe('600');
      expect(run(came('2026-12-12'))).toMatchObject({ code: 'missing-inflow', inflows: [] });
    });

    it('is not met by the pay of the one before it', () => {
      const inflows = [inflow('fifth', m('1500'), '2026-12-11')];
      const sources = [source({ payDays: [11, 24] })];
      expect(run({ accounts: [account('card', m('2900'))], sources, inflows })).toEqual({
        code: 'missing-inflow',
        sources: ['salary'],
        inflows: [],
      });
    });
  });
});

it('separate money neither creates spending nor calls for a missing payout', () => {
  const sources = [source({ separate: true, isPrimary: false, payDays: [15] })];
  expect(run({ sources, inflows: [inflow('a', m('770'), '2026-12-20')] })).toBe('600');
  expect(run({ sources })).toBe('600');
});
