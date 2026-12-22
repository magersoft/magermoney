import { describe, expect, it } from 'vitest';
import { parseCsv } from '../../scripts/import/csv.js';
import { mapRates } from '../../scripts/import/rates-mapper.js';

const CSV = [
  'Курсы пересчёта,,,',
  ',2015,2016,2017',
  'Курс USD/RUB,"60,14","69,72",',
  'Курс EUR/USD,"1,110","1,107","1,130"',
].join('\n');

describe('mapRates', () => {
  it('turns the yearly block into Jan-1 USD-based rates, skipping blanks', () => {
    const rates = mapRates(parseCsv(CSV))._unsafeUnwrap();
    expect(rates).toEqual([
      { base: 'RUB', date: '2015-01-01', value: '0.01662786831' },
      { base: 'RUB', date: '2016-01-01', value: '0.01434308663' },
      { base: 'EUR', date: '2015-01-01', value: '1.11' },
      { base: 'EUR', date: '2016-01-01', value: '1.107' },
      { base: 'EUR', date: '2017-01-01', value: '1.13' },
    ]);
  });
  it('fails when the year header is missing', () => {
    expect(mapRates(parseCsv('a,b\n1,2')).isErr()).toBe(true);
  });

  /*
   * The real export opens with a prose subtitle that names both rates in one
   * sentence — «Доход помесячно с 2015 г. • USD/RUB — твои годовые курсы
   * EUR/USD — годовые средние». Matched as a substring it wins over the rows
   * that hold the numbers, because it comes first, and its own columns are
   * empty. The block is found by its label, not by a mention of it.
   */
  it('is not fooled by a subtitle that mentions both rates', () => {
    const withSubtitle = [
      'Доход помесячно с 2015 г. • USD/RUB — твои годовые курсы EUR/USD — годовые средние,,,',
      CSV,
    ].join('\n');
    const rates = mapRates(parseCsv(withSubtitle))._unsafeUnwrap();
    expect(rates).toHaveLength(5);
    expect(rates[0]).toEqual({ base: 'RUB', date: '2015-01-01', value: '0.01662786831' });
  });

  /*
   * A label with nothing under it is not the row either: the sheet can repeat a
   * heading above the block, and picking the empty one yields zero rates while
   * reporting success.
   */
  it('skips a labelled row that carries no numbers and takes the one that does', () => {
    const twice = ['Курс USD/RUB,,,', ',2015,2016,2017', 'Курс USD/RUB,"60,14",,'].join('\n');
    expect(mapRates(parseCsv(twice))._unsafeUnwrap()).toEqual([
      { base: 'RUB', date: '2015-01-01', value: '0.01662786831' },
    ]);
  });

  /*
   * And when neither row holds a number, that is a file we failed to read, not
   * a file with no rates in it. The two used to print the same «0 rates».
   */
  it('fails rather than reporting an empty block as an answer', () => {
    const none = ['Курсы пересчёта,,,', ',2015,2016,2017', 'Курс чего-то ещё,1,2,3'].join('\n');
    expect(mapRates(parseCsv(none)).isErr()).toBe(true);
  });

  /*
   * A rate cell that holds something other than a number stops the import and
   * names its row and year, as an amount cell does; an empty one still means
   * no rate for that year. Skipped instead, a row of «1,08 $» would lose the
   * whole currency without a word, and the loose parser read «(60,14)» as
   * 60.14 and «1,00E+06» as 1.0006.
   */
  it.each(['(60,14)', '#DIV/0!', '1,00E+06', 'н/д', '1,08 $'])(
    'stops on a rate cell of %j, naming the row and the year',
    (cell) => {
      const odd = [',2015,2016,2017', `Курс USD/RUB,"60,14","${cell}",`, 'Курс EUR/USD,"1,110",,'];
      expect(mapRates(parseCsv(odd.join('\n')))._unsafeUnwrapErr().message).toBe(
        'Row 2: 2016 is not a number',
      );
    },
  );
  it('names every unreadable rate cell, in both rows, and none of their content', () => {
    const odd = [
      ',2015,2016,2017',
      'Курс USD/RUB,"1 234,56,00","69,72",н/д',
      'Курс EUR/USD,"1,08 $",,',
    ];
    const message = mapRates(parseCsv(odd.join('\n')))._unsafeUnwrapErr().message;
    expect(message).toBe(
      'Row 2: 2015 is not a number; 2017 is not a number\nRow 3: 2015 is not a number',
    );
  });
});
