import { describe, expect, it } from 'vitest';
import {
  CurrencyRegistry,
  Decimal,
  Money,
  parseMonthKey,
  type Account,
  type ClosedSnapshot,
  type LegacySnapshot,
  type Rate,
} from '@magermoney/domain';
import { capitalHistory } from '../src/modules/snapshots/application/capital-history.js';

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
const account = (id: string, amount: string, code: string) =>
  ({ id, balance: Money.of(amount, c(code)), archived: false }) as unknown as Account;
const legacy = (month: string, usd: string): LegacySnapshot => ({
  id: month,
  month: parseMonthKey(month)!,
  kind: 'legacy',
  takenOn: null,
  totals: [Money.of(usd, USD)],
  comment: null,
});
const closed = (month: string, takenOn: string, eur: string, price: string): ClosedSnapshot => ({
  id: month,
  month: parseMonthKey(month)!,
  kind: 'closed',
  takenOn,
  balances: [
    { accountId: 'usd', amount: Money.of('1000', USD) },
    { accountId: 'eur', amount: Money.of(eur, c('EUR')) },
    { accountId: 'card', amount: Money.of('-100', c('EUR')) },
  ],
  rates: [rate('EUR', price, takenOn)],
  plannedOutgoUsd: null,
  comment: null,
});

const today = '2026-12-27';
const ask = (over: Partial<Parameters<typeof capitalHistory>[0]> = {}) =>
  capitalHistory({
    snapshots: [
      legacy('2026-07', '1200'),
      legacy('2026-08', '1300'),
      closed('2026-10', '2026-11-12', '500', '1.2'),
      closed('2026-11', '2026-12-11', '600', '1.25'),
    ],
    accounts: [account('usd', '1300', 'USD'), account('eur', '600', 'EUR')],
    rates: [rate('EUR', '1.30', today)],
    today,
    display: USD,
    registry,
    ...over,
  });
const amount = (m: Money | null | undefined) => m?.amount.toString() ?? null;

describe('the capital month by month', () => {
  it('has every month from the first one to now, and says which nobody wrote down', () => {
    expect(ask().map((m) => [m.id, m.kind])).toEqual([
      ['2026-07', 'legacy'],
      ['2026-08', 'legacy'],
      ['2026-09', 'gap'],
      ['2026-10', 'closed'],
      ['2026-11', 'closed'],
      ['2026-12', 'open'],
    ]);
  });

  it('knows a month from the sheet as a total only, and guesses nothing inside it', () => {
    const [july, august, september] = ask();
    expect(amount(july!.total)).toBe('1200');
    expect(july!.held).toBeNull();
    expect(july!.change).toBeNull();
    expect(amount(august!.change)).toBe('100');
    expect(august!.parts).toBeNull();
    expect(september!.total).toBeNull();
    expect(september!.held).toBeNull();
  });

  it('puts one currency together over its accounts, a debt included', () => {
    const october = ask()[3]!;
    expect(october.held!.map((h) => [h.code, amount(h.value)])).toEqual([
      ['USD', '1000'],
      ['EUR', '480'],
    ]);
    expect(amount(october.total)).toBe('1480');
  });

  it('keeps the previous snapshot date even across gaps', () => {
    const months = ask();
    expect(months[3]!.against).toEqual({ month: { year: 2026, month: 8 }, takenOn: null });
    expect(months[4]!.against?.takenOn).toBe('2026-11-12');
    expect(months[0]!.against).toBeNull();
  });

  it('splits a change between two closes, and the two parts add up to it', () => {
    const november = ask()[4]!;
    expect(amount(november.parts!.saved)).toBe('125');
    expect(amount(november.parts!.rates)).toBe('20');
    expect(amount(november.change)).toBe('145');
  });

  it('ends with now, at today’s rates', () => {
    const now = ask().at(-1)!;
    expect(amount(now.total)).toBe('2080');
    expect(now.takenOn).toBeNull();
  });

  it('is now alone before the first close', () => {
    const months = ask({ snapshots: [] });
    expect(months.map((m) => [m.id, m.kind, amount(m.change)])).toEqual([
      ['2026-12', 'open', null],
    ]);
  });

  it('leaves the months between a late close and now as gaps', () => {
    const months = ask({ snapshots: [closed('2026-09', '2026-10-12', '500', '1.2')] });
    expect(months.map((m) => m.kind)).toEqual(['closed', 'gap', 'gap', 'open']);
  });

  it('shows a month from the sheet as unknown in a currency the sheet never had', () => {
    const july = ask({ display: c('KZT') })[0]!;
    expect(july.kind).toBe('legacy');
    expect(july.total).toBeNull();
  });
});
