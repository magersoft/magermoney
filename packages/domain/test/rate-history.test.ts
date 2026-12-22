import { describe, expect, it } from 'vitest';
import {
  CurrencyRegistry,
  Decimal,
  Money,
  RateHistory,
  RateMissingError,
  pickRatesOn,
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
