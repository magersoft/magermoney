import { describe, expect, it } from 'vitest';
import {
  CurrencyRegistry,
  Money,
  RateTable,
  SAMPLE_CURRENCIES,
  type Account,
  type Rate,
} from '@magermoney/domain';
import { ASSETS, composeCapital } from '../src/modules/dashboard/application/compose-capital.js';

const registry = new CurrencyRegistry(SAMPLE_CURRENCIES);
const cur = (code: string) => registry.get(code)._unsafeUnwrap();
const rate = (base: string, value: string): Rate => ({
  base,
  quote: 'USD',
  value: Money.of(value, cur('USD')).amount,
  date: '2026-09-17',
  source: 'api',
});
const table = new RateTable('2026-09-17', [rate('EUR', '1.2'), rate('RUB', '0.0125')], registry);
let n = 0;
const account = (amount: string, code: string, over: Partial<Account> = {}): Account => ({
  id: `a${(n += 1)}`,
  name: 'A',
  bank: 'B',
  country: 'PT',
  kind: 'bank_account',
  cardType: null,
  isSpending: false,
  isPinned: false,
  sortOrder: 0,
  archived: false,
  balance: Money.of(amount, cur(code)),
  ...over,
});
const none = Money.zero(cur('USD'));

describe('what the capital is made of', () => {
  it('adds the accounts of one currency together and puts the largest first', () => {
    const { parts } = composeCapital(
      [account('100', 'USD'), account('500', 'EUR'), account('300', 'USD')],
      none,
      table,
      cur('USD'),
    );

    expect(parts.map((p) => p.id)).toEqual(['EUR', 'USD']);
    expect(parts[1]!.held!.toString()).toBe('400');
    expect(parts[1]!.accounts).toBe(2);
    expect(parts[0]!.value.toString()).toBe('600');
    expect(parts.map((p) => p.share.toString())).toEqual(['0.6', '0.4']);
  });

  it('counts what is owned beside the accounts as a part of its own, after them', () => {
    const { parts } = composeCapital(
      [account('100', 'USD')],
      Money.of('300', cur('USD')),
      table,
      cur('USD'),
    );

    expect(parts.map((p) => p.id)).toEqual(['USD', ASSETS]);
    expect(parts[1]!.held).toBeNull();
    expect(parts[1]!.share.toString()).toBe('0.75');
  });

  it('nets a debt against the same currency, and never gives a debt a share', () => {
    const { parts, owed } = composeCapital(
      [account('1000', 'USD'), account('-250', 'USD'), account('-10', 'EUR')],
      none,
      table,
      cur('USD'),
    );

    expect(parts.map((p) => [p.id, p.held!.toString(), p.share.toString()])).toEqual([
      ['USD', '750', '1'],
    ]);
    expect(owed.map((m) => m.currency.code)).toEqual(['EUR']);
  });

  it('leaves out archived accounts, empty currencies and those without a rate', () => {
    const { parts } = composeCapital(
      [
        account('100', 'USD'),
        account('900', 'EUR', { archived: true }),
        account('0', 'RUB'),
        account('5', 'KZT'),
      ],
      none,
      table,
      cur('USD'),
    );

    expect(parts.map((p) => p.id)).toEqual(['USD']);
  });

  it('is empty when there is nothing', () => {
    expect(composeCapital([], none, table, cur('USD'))).toEqual({ parts: [], owed: [] });
  });
});
