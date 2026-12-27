import { describe, expect, it } from 'vitest';
import type { AccountDto } from '@magermoney/contracts';
import { CurrencyRegistry, Decimal, RateTable, type Currency } from '@magermoney/domain';
import { accountSections, archivedRows } from '../src/modules/accounts/application/account-list.js';
import { toAccount } from '../src/modules/accounts/domain/mappers.js';

const cur = (code: string, kind: 'fiat' | 'crypto' = 'fiat', scale = 2): Currency => ({
  code,
  kind,
  scale,
});
const registry = new CurrencyRegistry([
  cur('USD'),
  cur('EUR'),
  cur('GEL'),
  cur('BTC', 'crypto', 8),
]);
const rate = (base: string, value: string) => ({
  base,
  quote: 'USD' as const,
  value: new Decimal(value),
  date: '2026-12-26' as const,
  source: 'api' as const,
});
const table = new RateTable('2026-12-27', [rate('EUR', '1.25'), rate('BTC', '100000')], registry);
let order = 0;
const dto = (name: string, over: Partial<AccountDto> = {}): AccountDto =>
  ({
    id: name,
    name,
    bank: 'Bank',
    country: 'DE',
    currency: 'USD',
    kind: 'bank_account',
    cardType: null,
    isSpending: false,
    isPinned: false,
    cardLast4: null,
    cardNetwork: null,
    cardTier: null,
    cardExpires: null,
    colorway: null,
    note: null,
    sortOrder: order++,
    archivedAt: null,
    goalId: null,
    balance: '100',
    balanceRecordedAt: null,
    ...over,
  }) as AccountDto;

const sections = (dtos: AccountDto[], display = 'USD') =>
  accountSections(
    dtos.map((d) => toAccount(d, registry)),
    dtos,
    (money) => table.convert(money, display),
    display,
  );

describe('the list of accounts by provider', () => {
  it("puts a provider where its first account stands and keeps the owner's order inside", () => {
    const got = sections([
      dto('first', { bank: 'Alpha' }),
      dto('second', { bank: 'Beta', isPinned: true }),
      dto('third', { bank: 'Alpha' }),
      dto('fourth', { bank: 'Gamma' }),
    ]);

    expect(got.map((s) => [s.bank, s.rows.map((r) => r.id)])).toEqual([
      ['Alpha', ['first', 'third']],
      ['Beta', ['second']],
      ['Gamma', ['fourth']],
    ]);
    expect(got[1]!.rows[0]!.pinned).toBe(true);
  });

  it('gives a foreign account its worth in the display currency, and never repeats a home one', () => {
    const rows = sections([dto('home'), dto('abroad', { currency: 'EUR' })])[0]!.rows;

    expect(rows[0]!.converted).toBeUndefined();
    expect(rows[1]!.converted?.toString()).toBe('125');

    const inEuro = sections([dto('home'), dto('abroad', { currency: 'EUR' })], 'EUR')[0]!.rows;
    expect(inEuro[0]!.converted?.toString()).toBe('80');
    expect(inEuro[1]!.converted).toBeUndefined();
  });

  it('says there is no rate instead of a zero, and adds up no provider it cannot price whole', () => {
    const got = sections([dto('priced'), dto('lari', { currency: 'GEL' })])[0]!;

    expect(got.rows[1]!.converted).toBeNull();
    expect(got.total).toBeNull();
  });

  it('adds up a provider only when there is something to add', () => {
    expect(sections([dto('one')])[0]!.total).toBeNull();
    expect(sections([dto('one'), dto('two', { currency: 'EUR' })])[0]!.total?.toString()).toBe(
      '225',
    );
  });

  it('knows a provider it cannot add up whole: one account has no balance written', () => {
    const got = sections([dto('one'), dto('two', { balance: null })])[0]!;
    expect(got.written).toBe(false);
    expect(sections([dto('one'), dto('two', { balance: '0' })])[0]!.written).toBe(true);
  });

  it('tells an account nobody wrote a balance for from an empty one', () => {
    const rows = sections([dto('empty', { balance: '0' }), dto('unknown', { balance: null })])[0]!
      .rows;
    expect(rows.map((r) => r.written)).toEqual([true, false]);
  });

  it('names a country only where it tells accounts of one provider apart', () => {
    const [one, two] = sections([
      dto('a', { bank: 'One', country: 'DE' }),
      dto('b', { bank: 'One', country: 'DE' }),
      dto('c', { bank: 'Two', country: 'DE' }),
      dto('d', { bank: 'Two', country: 'GE' }),
    ]);
    expect(one!.rows.map((r) => r.country)).toEqual([null, null]);
    expect(two!.rows.map((r) => r.country)).toEqual(['DE', 'GE']);
  });

  it('shows a card by its last four digits only', () => {
    const rows = sections([
      dto('card', { kind: 'card', cardType: 'credit', cardLast4: '4111111111111234' as never }),
      dto('cash', { kind: 'cash', cardLast4: '9999' }),
    ])[0]!.rows;
    expect(rows.map((r) => [r.last4, r.credit])).toEqual([
      ['1234', true],
      [null, false],
    ]);
  });

  it('names the provider on every archived row, which stands outside the groups', () => {
    const dtos = [dto('old', { bank: 'Alpha', archivedAt: '2026-01-01T00:00:00.000Z' })];
    const rows = archivedRows(
      dtos.map((d) => toAccount(d, registry)),
      dtos,
      (money) => table.convert(money, 'USD'),
      'USD',
    );
    expect(rows.map((r) => [r.id, r.bank])).toEqual([['old', 'Alpha']]);
  });
});
