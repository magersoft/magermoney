import { describe, expect, it } from 'vitest';
import { CurrencyRegistry, Money, SAMPLE_CURRENCIES, type Account } from '@magermoney/domain';
import { debtsOf } from '../src/modules/dashboard/application/debts.js';

const registry = new CurrencyRegistry(SAMPLE_CURRENCIES);
const account = (amount: string, code: string, over: Partial<Account> = {}): Account => ({
  id: `${amount}${code}`,
  name: 'A',
  bank: 'B',
  country: 'PT',
  kind: 'bank_account',
  cardType: null,
  isSpending: false,
  isPinned: false,
  sortOrder: 0,
  archived: false,
  balance: Money.of(amount, registry.get(code)._unsafeUnwrap()),
  ...over,
});
const owed = (...accounts: Account[]) =>
  debtsOf(accounts).map((m) => `${m.toString()} ${m.currency.code}`);

describe('what is owed', () => {
  it('is said for each currency held below zero', () => {
    expect(owed(account('500', 'USD'), account('-40', 'EUR'), account('-10', 'EUR'))).toEqual([
      '-50 EUR',
    ]);
  });

  it('is nothing where money in the same currency covers it, or the account is archived', () => {
    expect(owed(account('-40', 'EUR'), account('60', 'EUR'))).toEqual([]);
    expect(owed(account('-40', 'EUR', { archived: true }))).toEqual([]);
    expect(owed()).toEqual([]);
  });
});
