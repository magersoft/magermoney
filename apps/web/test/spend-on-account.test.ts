import { describe, expect, it } from 'vitest';
import type { AccountDto, SpendDto } from '@magermoney/contracts';
import { Decimal, CurrencyRegistry, RateTable } from '@magermoney/domain';
import {
  afterSpend,
  seenOf,
  wayOn,
  type SpendAnswer,
} from '@/modules/spends/application/spend-on-account';

const at = '2026-12-26T10:00:00.000Z';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const stated = { id: id(1), version: '5', amount: '1412.9', at };
const account = (over: Partial<AccountDto> = {}) =>
  ({
    id: id(10),
    currency: 'EUR',
    balance: '1364.9',
    stated,
    current: { id: id(2), version: '7' },
    ...over,
  }) as AccountDto;
const spend = (over: Partial<SpendDto> = {}) =>
  ({
    id: id(20),
    version: '1',
    accountId: id(10),
    way: 'debit',
    amount: '18',
    currency: 'EUR',
    accountAmount: '18',
    budgetId: id(30),
    budgetAmount: '18',
    spentOn: '2026-12-30',
    note: null,
    createdAt: '2026-12-30T10:00:00.000Z',
    knownAt: '2026-12-30T10:00:00.000Z',
    updatedAt: '2026-12-30T10:00:00.000Z',
    ...over,
  }) as SpendDto;
const registry = CurrencyRegistry.sample();
const rate = (base: string, value: string) => ({
  base,
  quote: 'USD',
  date: '2026-12-29',
  value: new Decimal(value),
  source: 'exchangerate.dev' as const,
});
const table = new RateTable('2026-12-29', [rate('EUR', '1.25'), rate('RUB', '0.0125')], registry);
const next = (over: Partial<SpendAnswer> = {}): SpendAnswer => ({
  amount: '18',
  currency: 'EUR',
  spentOn: '2026-12-30',
  way: 'debit',
  ...over,
});
const ask = (s: SpendDto, a: AccountDto, n: SpendAnswer | null) =>
  afterSpend(s, a, n, table, registry);
const becomes = (s: SpendDto, a: AccountDto, n: SpendAnswer | null) => {
  const answer = ask(s, a, n);
  return answer.kind === 'moves' ? answer.to.toString() : answer.kind;
};

describe('what the account becomes before the press', () => {
  it('takes the difference of a corrected Spend, and gives a deleted one back (C1, C2)', () => {
    expect(becomes(spend(), account(), next({ amount: '25' }))).toBe('1357.9');
    const corrected = spend({ amount: '25', accountAmount: '25' });
    expect(becomes(corrected, account({ balance: '1357.9' }), null)).toBe('1382.9');
  });

  it('gives back what an answer of «already taken» no longer takes (B5)', () => {
    expect(becomes(spend(), account({ balance: '112' }), next({ way: 'counted' }))).toBe('130');
  });

  it('counts from the balance as it is by now (B7)', () => {
    expect(becomes(spend(), account({ balance: '1394.9' }), next())).toBe('same');
    expect(becomes(spend(), account({ balance: '1424.9' }), next({ amount: '20' }))).toBe('1422.9');
  });

  it('moves nothing past a balance written by hand after the Spend (C3)', () => {
    const later = account({ stated: { ...stated, at: '2026-12-30T10:00:00.001Z' } });
    expect(becomes(spend(), later, next({ amount: '25' }))).toBe('absorbed');
    expect(becomes(spend(), later, null)).toBe('absorbed');
  });

  it('compares the moments by time and not as text', () => {
    const later = account({ stated: { ...stated, at: '2026-12-30T10:00:00.000001Z' } });
    expect(becomes(spend(), later, null)).toBe('absorbed');
  });

  it('never moves it for a Spend out of a balance (A3)', () => {
    const fromBalance = spend({ way: 'balance', amount: '80', accountAmount: '80' });
    expect(becomes(fromBalance, account(), next({ amount: '150', way: 'balance' }))).toBe('same');
    expect(becomes(fromBalance, account(), null)).toBe('same');
  });

  it('says nothing changes where nothing that moves it was changed', () => {
    expect(becomes(spend(), account(), next())).toBe('same');
    expect(
      becomes(spend({ way: 'counted' }), account(), next({ way: 'counted', amount: '40' })),
    ).toBe('same');
  });

  it('is about right in another currency, exact while the price is as it was, unknown with no rate', () => {
    const inRoubles = account({ currency: 'RUB', balance: '10000' });
    const bought = spend({ accountAmount: '2000', amount: '20' });
    const dearer = ask(bought, inRoubles, next({ amount: '30' }));
    expect(dearer).toMatchObject({ kind: 'moves', about: true });
    expect(dearer.kind === 'moves' && dearer.to.toString()).toBe('9000');
    /* The price the server wrote is not worked out again for another answer. */
    const counted = ask(bought, inRoubles, next({ amount: '20', way: 'counted' }));
    expect(counted).toMatchObject({ kind: 'moves', about: false });
    expect(counted.kind === 'moves' && counted.to.toString()).toBe('12000');
    expect(ask(bought, inRoubles, next({ amount: '30', currency: 'GEL' })).kind).toBe('unknown');
    expect(afterSpend(bought, inRoubles, next({ amount: '30' }), undefined, registry).kind).toBe(
      'unknown',
    );
  });

  it('names what the promise was worked out from', () => {
    expect(seenOf(account())).toEqual({
      current: { id: id(2), version: '7' },
      stated: { id: id(1), version: '5' },
    });
    expect(seenOf(account({ stated: null, current: null }))).toEqual({
      current: null,
      stated: null,
    });
  });
});

describe('the way a new day asks for', () => {
  const day = '2026-12-26';
  it('is told by the day of the last balance written by hand', () => {
    expect(wayOn('2026-12-27', account(), () => day)).toBe('debit');
    expect(wayOn('2026-12-25', account(), () => day)).toBe('counted');
    expect(wayOn(day, account(), () => day)).toBe('ask');
    expect(wayOn('2026-12-01', account({ stated: null }), () => day)).toBe('debit');
  });
});
