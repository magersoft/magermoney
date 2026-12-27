import { describe, expect, it } from 'vitest';
import {
  CurrencyRegistry,
  Decimal,
  Money,
  monthResult,
  parseMonthKey,
  previewSnapshot,
  RateHistory,
  type Account,
  type ClosedSnapshot,
  type LegacySnapshot,
  type Rate,
} from '@magermoney/domain';
import { sinceClose } from '../src/modules/snapshots/application/since-close.js';

const registry = CurrencyRegistry.sample();
const c = (code: string) => registry.get(code)._unsafeUnwrap();
const USD = c('USD');
const rate = (base: string, value: string, date: string): Rate => ({
  base,
  quote: 'USD',
  value: new Decimal(value),
  date,
  source: 'api',
});
const account = (id: string, amount: string, code: string, archived = false) =>
  ({ id, balance: Money.of(amount, c(code)), archived }) as unknown as Account;

const november: ClosedSnapshot = {
  id: 'nov',
  month: parseMonthKey('2026-11')!,
  kind: 'closed',
  takenOn: '2026-12-11',
  balances: [
    { accountId: 'usd', amount: Money.of('1000', USD) },
    { accountId: 'eur', amount: Money.of('500', c('EUR')) },
  ],
  rates: [rate('EUR', '1.25', '2026-12-11')],
  plannedOutgoUsd: null,
  comment: null,
};
const october: LegacySnapshot = {
  id: 'oct',
  month: parseMonthKey('2026-10')!,
  kind: 'legacy',
  takenOn: null,
  totals: [Money.of('1500', USD)],
  comment: null,
} as LegacySnapshot;

const today = '2026-12-27';
const accounts = [account('usd', '1300', 'USD'), account('eur', '450', 'EUR')];
const rates = [rate('EUR', '1.30', today)];
const ask = (over: Partial<Parameters<typeof sinceClose>[0]> = {}) =>
  sinceClose({ snapshots: [november], accounts, rates, today, display: USD, registry, ...over });

describe('since the last close', () => {
  it('splits the change into what was put aside and what the rates did', () => {
    const since = ask()!;
    /* 1000 + 500 × 1.25 = 1625; now 1300 + 450 × 1.30 = 1885. */
    expect(since.before.toString()).toBe('1625');
    expect(since.now.toString()).toBe('1885');
    expect(since.parts!.saved.toString()).toBe('235');
    expect(since.parts!.rates.toString()).toBe('25');
    expect(since.change.toString()).toBe('260');
    expect(since.takenOn).toBe('2026-12-11');
  });

  it('is what the close would show if the month were closed now', () => {
    const result = monthResult({
      previous: november,
      current: previewSnapshot({
        month: parseMonthKey('2026-12')!,
        today,
        accounts,
        rates,
        plannedOutgoUsd: null,
        comment: null,
      }),
      inflows: [],
      history: new RateHistory([], registry),
      display: USD,
      registry,
    });
    const since = ask()!;
    expect(since.parts!.saved.toString()).toBe(result.saved!.toString());
    expect(since.parts!.rates.toString()).toBe(result.revaluation!.toString());
    expect(since.now.toString()).toBe(result.capital!.toString());
  });

  it('does not split what follows a month from the sheet, and says the change whole', () => {
    const since = ask({ snapshots: [october] })!;
    expect(since.parts).toBeNull();
    expect(since.change.toString()).toBe('385');
  });

  it('keeps every close the currency can show, oldest first', () => {
    expect(ask({ snapshots: [october, november] })!.closes.map(String)).toEqual(['1500', '1625']);
  });

  it('has nothing to say before the first close, or in a currency the close cannot show', () => {
    expect(ask({ snapshots: [] })).toBeNull();
    expect(ask({ snapshots: [october], display: c('KZT') })).toBeNull();
  });
});
