import { describe, expect, it } from 'vitest';
import { outflowsToDate, type OutflowsInput } from '../src/index.js';
import {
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
      expect(run(input)).toEqual({ code: 'unplaced', inflows: ['i'], assets: [] });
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
            inflow('before', m('3000'), '2026-12-10'),
            inflow('after', m('3000'), '2026-12-29'),
          ],
        }),
      ).toBe('600');
    });

    it('not recorded yet is no fact: its pay day has passed and the balances may hold it', () => {
      const sources = [source({ payDays: [20] })];
      const accounts = [account('card', m('1000'))];
      expect(run({ accounts, sources })).toEqual({ code: 'missing-inflow', sources: ['salary'] });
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
      expect(run({ accounts: [account('card', m('2500'))] })).toEqual({ code: 'more-money' });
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
        asset({ acquiredOn: '2026-12-10' }),
        asset({ acquiredOn: '2026-12-29' }),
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
      ).toEqual({ code: 'unplaced', inflows: [], assets: ['car'] });
    });
  });
});
