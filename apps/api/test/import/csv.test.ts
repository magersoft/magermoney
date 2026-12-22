import { describe, expect, it } from 'vitest';
import { parseCsv } from '../../scripts/import/csv.js';
import { parseRuNumber } from '../../scripts/import/numbers.js';
import { DIGITS_CELL, NOT_AMOUNTS } from './not-amounts.js';

describe('parseCsv', () => {
  it('handles quotes, embedded commas, newlines and CRLF', () => {
    expect(parseCsv('a,b\r\n"x, y","line1\nline2"\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'line1\nline2'],
    ]);
    expect(parseCsv('a,"he said ""hi"""')).toEqual([['a', 'he said "hi"']]);
  });
});

describe('parseRuNumber', () => {
  it('reads spreadsheet numbers into decimal strings', () => {
    expect(parseRuNumber('2 100 675,19')).toBe('2100675.19');
    expect(parseRuNumber('0,00')).toBe('0');
    expect(parseRuNumber('14 000,00')).toBe('14000');
    expect(parseRuNumber('$1 259,80')).toBe('1259.80');
    expect(parseRuNumber('-')).toBeNull();
    expect(parseRuNumber('')).toBeNull();
    expect(parseRuNumber('abc')).toBeNull();
  });
  it('reads the shapes the sheet types: a sign, a currency, grouped digits, kopecks', () => {
    expect(parseRuNumber('-$1 259,80')).toBe('-1259.80');
    expect(parseRuNumber('$-5,00')).toBe('-5');
    expect(parseRuNumber('€9 100,50')).toBe('9100.50');
    expect(parseRuNumber('450\u00a0000,00\u00a0₽')).toBe('450000');
    expect(parseRuNumber('-13 500,00 ₽')).toBe('-13500');
    expect(parseRuNumber('1\u202f234,00')).toBe('1234');
    expect(parseRuNumber('0,33')).toBe('0.33');
  });
  /*
   * The loose parser dropped every character but digits, commas, points and
   * minus signs before checking the shape: «#DIV/0!» read as 0, «(500,00)» as
   * +500, «1,00E+06» as 1.0006.
   */
  it.each([
    ...NOT_AMOUNTS,
    DIGITS_CELL,
    '−500,00',
    '1.5',
    '1 2345,00',
    '+500',
    '500\n500',
    '1\t234',
  ])('refuses %j, which is not an amount', (cell) => {
    expect(parseRuNumber(cell)).toBeNull();
  });
});
