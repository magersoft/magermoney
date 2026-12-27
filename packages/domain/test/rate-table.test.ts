import { describe, expect, it } from 'vitest';
import {
  CurrencyRegistry,
  Money,
  RateMissingError,
  RateTable,
  UnknownCurrencyError,
  type Rate,
  Decimal,
} from '../src/index.js';

const reg = CurrencyRegistry.sample();
const c = (code: string) => reg.get(code)._unsafeUnwrap();
const rate = (base: string, value: string): Rate => ({
  base,
  quote: 'USD',
  value: new Decimal(value),
  date: '2026-09-11',
  source: 'api',
});
const table = new RateTable(
  '2026-09-11',
  [rate('EUR', '1.16'), rate('RUB', '0.011911'), rate('BTC', '77389.36'), rate('USD', '1')],
  reg,
);

describe('RateTable', () => {
  it('converts through USD as the cross currency', () => {
    expect(
      table
        .convert(Money.of('100', c('EUR')), 'USD')
        ._unsafeUnwrap()
        .toString(),
    ).toBe('116');
    expect(
      table
        .convert(Money.of('116', c('USD')), 'EUR')
        ._unsafeUnwrap()
        .round()
        .toString(),
    ).toBe('100');
    expect(
      table
        .convert(Money.of('1', c('BTC')), 'RUB')
        ._unsafeUnwrap()
        .round()
        .toString(),
    ).toBe('6497301.65');
  });

  it('is identity for the same currency', () => {
    expect(
      table
        .convert(Money.of('5', c('EUR')), 'EUR')
        ._unsafeUnwrap()
        .toString(),
    ).toBe('5');
  });

  it('fails with RateMissingError when a leg is missing', () => {
    const e = table.convert(Money.of('1', c('EUR')), 'KZT')._unsafeUnwrapErr();
    expect(e).toBeInstanceOf(RateMissingError);
    expect((e as RateMissingError).base).toBe('KZT');
  });

  it('fails with UnknownCurrencyError for an unknown target', () => {
    expect(table.convert(Money.of('1', c('EUR')), 'XYZ')._unsafeUnwrapErr()).toBeInstanceOf(
      UnknownCurrencyError,
    );
  });

  /* What a person keeps on the list is what they hold money in; every rate is to the dollar all the same. */
  it('knows the dollar itself, whether or not it is on the list', () => {
    const noDollars = new CurrencyRegistry([c('EUR'), c('RUB')]);
    const t = new RateTable(
      '2026-09-11',
      [rate('EUR', '1.16'), rate('RUB', '0.011911')],
      noDollars,
    );
    const dollars = t.convert(Money.of('100', c('EUR')), 'USD')._unsafeUnwrap();
    expect(dollars.toString()).toBe('116');
    expect(dollars.currency).toMatchObject({ code: 'USD', scale: 2 });
    expect(t.convert(dollars, 'EUR')._unsafeUnwrap().toString()).toBe('100');
    expect(
      t
        .convert(Money.of('5', c('USD')), 'USD')
        ._unsafeUnwrap()
        .toString(),
    ).toBe('5');
    expect(t.convert(Money.of('1', c('EUR')), 'GEL')._unsafeUnwrapErr()).toBeInstanceOf(
      UnknownCurrencyError,
    );
  });

  it('reports a missing rate to the dollar as one, with no dollar on the list', () => {
    const t = new RateTable('2026-09-11', [], new CurrencyRegistry([c('EUR')]));
    expect(t.convert(Money.of('1', c('EUR')), 'USD')._unsafeUnwrapErr()).toMatchObject({
      code: 'RATE_MISSING',
      base: 'EUR',
    });
  });

  it('never returns NaN or zero for a missing rate', () => {
    const empty = new RateTable('2026-09-11', [], reg);
    expect(empty.rateOf('EUR').isErr()).toBe(true);
  });

  it('treats a stored zero rate as missing', () => {
    const t = new RateTable('2026-09-11', [rate('EUR', '0')], reg);
    expect(t.rateOf('EUR')._unsafeUnwrapErr()).toBeInstanceOf(RateMissingError);
    expect(t.convert(Money.of('1', c('EUR')), 'USD')._unsafeUnwrapErr()).toBeInstanceOf(
      RateMissingError,
    );
  });

  it('treats a stored infinite rate as missing', () => {
    const t = new RateTable(
      '2026-09-11',
      [
        {
          base: 'EUR',
          quote: 'USD',
          value: new Decimal(Infinity),
          date: '2026-09-11',
          source: 'api',
        },
      ],
      reg,
    );
    expect(t.rateOf('EUR')._unsafeUnwrapErr()).toBeInstanceOf(RateMissingError);
    expect(t.convert(Money.of('1', c('EUR')), 'USD')._unsafeUnwrapErr()).toBeInstanceOf(
      RateMissingError,
    );
  });
});
