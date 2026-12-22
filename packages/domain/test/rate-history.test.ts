import { describe, expect, it } from 'vitest';
import {
  CurrencyRegistry,
  Decimal,
  Money,
  RateHistory,
  RateMissingError,
  UnknownCurrencyError,
  inflowValue,
  pickRatesOn,
  type Inflow,
  type Rate,
  type RateSource,
} from '../src/index.js';

const reg = CurrencyRegistry.sample();
const c = (code: string) => reg.get(code)._unsafeUnwrap();
const rate = (base: string, date: string, value: string, source: RateSource = 'api'): Rate => ({
  base,
  quote: 'USD',
  value: new Decimal(value),
  date,
  source,
});

describe('pickRatesOn', () => {
  it('picks the newest row on or before the date per base', () => {
    const first = rate('EUR', '2026-11-01', '1.10');
    const later = rate('EUR', '2026-11-03', '1.20');
    expect(pickRatesOn([later, first], '2026-11-02')).toEqual([first]);
  });

  it('lets a manual row beat an api row of the same day, in either order', () => {
    const api = rate('EUR', '2026-11-02', '1.10');
    const manual = rate('EUR', '2026-11-02', '1.15', 'manual');
    expect(pickRatesOn([api, manual], '2026-11-02')).toEqual([manual]);
    expect(pickRatesOn([manual, api], '2026-11-02')).toEqual([manual]);
  });

  it('lets a newer api row beat an older manual row', () => {
    const manual = rate('EUR', '2026-11-01', '1.15', 'manual');
    const api = rate('EUR', '2026-11-02', '1.10');
    expect(pickRatesOn([api, manual], '2026-11-02')).toEqual([api]);
    expect(pickRatesOn([manual, api], '2026-11-02')).toEqual([api]);
  });

  it('counts a row dated on the day and ignores rows after it', () => {
    const onTheDay = rate('RUB', '2026-11-02', '0.012');
    expect(pickRatesOn([rate('EUR', '2026-11-03', '1.20'), onTheDay], '2026-11-02')).toEqual([
      onTheDay,
    ]);
  });

  it('leaves out a base with no row on or before the date, and keeps the others', () => {
    const eur = rate('EUR', '2026-11-01', '1.10');
    const rub = rate('RUB', '2026-11-05', '0.012');
    expect(pickRatesOn([eur, rub], '2026-11-02')).toEqual([eur]);
  });

  it('keeps every field of the row it picks, so the caller can map it back', () => {
    const row = { ...rate('EUR', '2026-11-01', '1.10'), userId: 'u1' };
    expect(pickRatesOn([row], '2026-11-01')[0]).toBe(row);
  });
});

describe('RateHistory', () => {
  const history = new RateHistory(
    [rate('EUR', '2026-11-05', '1.20'), rate('EUR', '2026-11-01', '1.10')],
    reg,
  );

  it('converts with the rates of the day it is asked about', () => {
    const tenEuros = Money.of('10', c('EUR'));
    expect(history.tableOn('2026-11-03').convert(tenEuros, 'USD')._unsafeUnwrap().toString()).toBe(
      '11',
    );
    expect(history.tableOn('2026-11-05').convert(tenEuros, 'USD')._unsafeUnwrap().toString()).toBe(
      '12',
    );
  });

  it('dates the table with the day asked about', () => {
    expect(history.tableOn('2026-11-03').date).toBe('2026-11-03');
  });

  it('knows only USD before its first row', () => {
    expect(history.tableOn('2026-11-01').rateOf('EUR')._unsafeUnwrap().toString()).toBe('1.1');
    const table = history.tableOn('2026-10-31');
    expect(table.rateOf('USD')._unsafeUnwrap().toString()).toBe('1');
    expect(table.rateOf('EUR')._unsafeUnwrapErr()).toBeInstanceOf(RateMissingError);
  });
});

describe('inflowValue', () => {
  // RUB moves between the 1st and the 4th; so does EUR, the display currency.
  const history = new RateHistory(
    [
      rate('RUB', '2026-11-01', '0.010'),
      rate('RUB', '2026-11-04', '0.012'),
      rate('EUR', '2026-11-01', '1.25'),
      rate('EUR', '2026-11-04', '1.10'),
    ],
    reg,
  );
  const inflow = (over: Partial<Inflow> = {}): Inflow => ({
    id: 'i1',
    incomeSourceId: 's1',
    amount: Money.of('1000', c('RUB')),
    receivedOn: '2026-11-03',
    realisedRateToUsd: null,
    accountId: null,
    creditedAmount: null,
    note: null,
    ...over,
  });
  const value = (i: Inflow, display = 'EUR', h = history) =>
    inflowValue(i, h, c(display))._unsafeUnwrap();

  it('converts at the rates of the day it arrived, not of a later day', () => {
    // 1000 × 0.010 = 10 USD on the 3rd, and 10 / 1.25 = 8 EUR.
    const v = value(inflow());
    expect(v.currency.code).toBe('EUR');
    expect(v.toString()).toBe('8');
    expect(
      value(inflow({ receivedOn: '2026-11-04' }))
        .round()
        .toString(),
    ).toBe('10.91');
  });

  it('takes the USD rate recorded with it over the loaded rate of that day', () => {
    // 1000 × 0.011 = 11 USD, into EUR at the 3rd's 1.25.
    expect(value(inflow({ realisedRateToUsd: new Decimal('0.011') })).toString()).toBe('8.8');
  });

  it('needs no loaded rate at all for USD when it carries its own rate', () => {
    const empty = new RateHistory([], reg);
    const v = value(inflow({ realisedRateToUsd: new Decimal('0.011') }), 'USD', empty);
    expect(v.toString()).toBe('11');
  });

  it('is its own amount in its own currency, whatever rate it carries', () => {
    const empty = new RateHistory([], reg);
    expect(value(inflow(), 'RUB', empty).toString()).toBe('1000');
    // The recorded rate rounds 1/usdRub; a round trip through USD would not give 1000 back.
    expect(
      value(inflow({ realisedRateToUsd: new Decimal('0.011') }), 'RUB', history).toString(),
    ).toBe('1000');
  });

  it('reads a rate recorded on a USD receipt as the 1 it has to be', () => {
    const dollars = inflow({
      amount: Money.of('100', c('USD')),
      realisedRateToUsd: new Decimal('2'),
    });
    expect(value(dollars).toString()).toBe('80');
  });

  it('cannot price it when its currency has no rate on or before its day', () => {
    const early = inflow({ receivedOn: '2026-10-31' });
    expect(inflowValue(early, history, c('USD'))._unsafeUnwrapErr()).toBeInstanceOf(
      RateMissingError,
    );
  });

  it('cannot price it when the display currency has no rate on its day, even with its own rate', () => {
    const early = inflow({ receivedOn: '2026-10-31', realisedRateToUsd: new Decimal('0.011') });
    expect(inflowValue(early, history, c('EUR'))._unsafeUnwrapErr()).toBeInstanceOf(
      RateMissingError,
    );
  });

  it('does not know a display currency the registry does not', () => {
    const stranger = { code: 'XXX', kind: 'fiat' as const, scale: 2 };
    expect(inflowValue(inflow(), history, stranger)._unsafeUnwrapErr()).toBeInstanceOf(
      UnknownCurrencyError,
    );
  });
});
