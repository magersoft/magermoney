import { describe, expect, it } from 'vitest';
import { parseCsv } from '../../scripts/import/csv.js';
import { mapHistory } from '../../scripts/import/history-mapper.js';
import { parseRuMonth } from '../../scripts/import/numbers.js';
import { DIGITS_CELL, DIGITS_TRACE, NOT_AMOUNTS } from './not-amounts.js';

const GENITIVE = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
];

describe('parseRuMonth', () => {
  it('reads every genitive month name with its year', () => {
    expect(GENITIVE.map((name) => parseRuMonth(`${name} 2025`))).toEqual(
      GENITIVE.map((_, i) => ({ year: 2025, month: i + 1 })),
    );
    expect(parseRuMonth('мая 2024')).toEqual({ year: 2024, month: 5 });
  });
  it('tolerates a capital letter and extra spaces', () => {
    expect(parseRuMonth('  Июня\u00a0 2023 ')).toEqual({ year: 2023, month: 6 });
  });
  it('refuses a nominative name, a missing year and anything else', () => {
    expect(parseRuMonth('январь 2026')).toBeNull();
    expect(parseRuMonth('май 2024')).toBeNull();
    expect(parseRuMonth('июня')).toBeNull();
    expect(parseRuMonth('июня 23')).toBeNull();
    expect(parseRuMonth('2023-06')).toBeNull();
    expect(parseRuMonth('')).toBeNull();
  });
});

const HEADER = 'Месяц/Год,USD,EUR,RUB,Сохранено USD,Сохранено EUR,Сохранено RUB,Комментарий';

/**
 * Synthetic sheet. The «Сохранено» columns never equal the totals, and
 * December's hold «н/д»: a mapper that read them would either return their
 * numbers or stop on the December row. January is the live row, February a
 * forecast with empty cells.
 */
const CSV = [
  'История накоплений,,,,,,,',
  HEADER,
  'октября 2025,"$10 000,00","€9 100,50","900 000,00 ₽",,,,Первый месяц',
  'ноября 2025,"$10 500,00","€9 600,00","950 500,25 ₽","$500,00","€499,50","50 500,25 ₽",',
  'декабря 2025,"-$1 800,00","€8 900,00","880 000,00 ₽",н/д,н/д,н/д,"Отпуск, билеты"',
  'января 2026,"$11 000,00","€10 000,00","1 000 000,00 ₽","$1 200,00","€1 100,00","120 000,00 ₽",живая строка',
  'февраля 2026,"$12 000,00",,,,,,прогноз',
].join('\n');

const sheet = (...rows: string[]) => parseCsv([HEADER, ...rows].join('\n'));
const errorOf = (r: ReturnType<typeof mapHistory>) => r._unsafeUnwrapErr().message;

describe('mapHistory', () => {
  it('reads the three totals and the comment of each month, never the «Сохранено» columns', () => {
    expect(mapHistory(parseCsv(CSV), { year: 2025, month: 12 })._unsafeUnwrap()).toEqual([
      {
        month: '2025-10',
        totals: [
          { currency: 'USD', amount: '10000' },
          { currency: 'EUR', amount: '9100.50' },
          { currency: 'RUB', amount: '900000' },
        ],
        comment: 'Первый месяц',
      },
      {
        month: '2025-11',
        totals: [
          { currency: 'USD', amount: '10500' },
          { currency: 'EUR', amount: '9600' },
          { currency: 'RUB', amount: '950500.25' },
        ],
        comment: null,
      },
      {
        month: '2025-12',
        totals: [
          { currency: 'USD', amount: '-1800' },
          { currency: 'EUR', amount: '8900' },
          { currency: 'RUB', amount: '880000' },
        ],
        comment: 'Отпуск, билеты',
      },
    ]);
  });

  it('stops after the last month written down: the live row and the forecast are not read', () => {
    const upToDecember = mapHistory(parseCsv(CSV), { year: 2025, month: 12 })._unsafeUnwrap();
    expect(upToDecember.map((m) => m.month)).toEqual(['2025-10', '2025-11', '2025-12']);
    // Up to January, the forecast row with its empty cells is still never read.
    const upToJanuary = mapHistory(parseCsv(CSV), { year: 2026, month: 1 })._unsafeUnwrap();
    expect(upToJanuary.map((m) => m.month)).toEqual(['2025-10', '2025-11', '2025-12', '2026-01']);
  });

  it('never reads a row after the last month, even one that is not a month', () => {
    const rows = sheet(
      'октября 2025,"$1,00","€1,00","1,00 ₽",,,,',
      'Прогноз на 2026,"$2,00",,,,,,',
      'октября 2025,"$3,00","€3,00","3,00 ₽",,,,',
    );
    expect(
      mapHistory(rows, { year: 2025, month: 10 })
        ._unsafeUnwrap()
        .map((m) => m.month),
    ).toEqual(['2025-10']);
  });

  it('skips empty rows between months', () => {
    const rows = sheet(
      'октября 2025,"$1,00","€1,00","1,00 ₽",,,,',
      ',,,,,,,',
      'ноября 2025,"$2,00","€2,00","2,00 ₽",,,,',
    );
    expect(
      mapHistory(rows, { year: 2025, month: 11 })
        ._unsafeUnwrap()
        .map((m) => m.month),
    ).toEqual(['2025-10', '2025-11']);
  });

  it('names both months around a gap', () => {
    const rows = sheet(
      'октября 2025,"$1,00","€1,00","1,00 ₽",,,,',
      'декабря 2025,"$2,00","€2,00","2,00 ₽",,,,',
    );
    const message = errorOf(mapHistory(rows, { year: 2025, month: 12 }));
    expect(message).toContain('Row 3');
    expect(message).toContain('2025-10');
    expect(message).toContain('2025-12');
  });

  it('names both rows of a repeated month', () => {
    const rows = sheet(
      'октября 2025,"$1,00","€1,00","1,00 ₽",,,,',
      'ноября 2025,"$2,00","€2,00","2,00 ₽",,,,',
      'ноября 2025,"$3,00","€3,00","3,00 ₽",,,,',
      'декабря 2025,"$4,00","€4,00","4,00 ₽",,,,',
    );
    const message = errorOf(mapHistory(rows, { year: 2025, month: 12 }));
    expect(message).toBe('Row 4: 2025-11 repeats row 3');
  });

  it('lists every unreadable row in one error', () => {
    const rows = sheet(
      'октября 2025,"$1,00","€1,00","1,00 ₽",,,,',
      'ноября 2025,много,"€2,00","2,00 ₽",,,,',
      'декабря 2025,"$3,00","€3,00",,,,,',
      'январь 2026,"$4,00","€4,00","4,00 ₽",,,,',
      'февраля 2026,"$5,00","€5,00","5,00 ₽",,,,',
    );
    const lines = errorOf(mapHistory(rows, { year: 2026, month: 2 })).split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^Row 3 \(2025-11\): USD/);
    expect(lines[1]).toMatch(/^Row 4 \(2025-12\): RUB/);
    expect(lines[2]).toMatch(/^Row 5: /);
  });

  /*
   * A parser that dropped every character but digits, commas, points and
   * minus signs would read "#DIV/0!" as 0 and write it as a total for good.
   */
  it('refuses a cell that only reads as a number once its letters are dropped', () => {
    const bad = [...NOT_AMOUNTS, '1,5 млн', '−500,00'];
    const rows = sheet(
      ...bad.map((cell, i) => `${GENITIVE[i]} 2025,"${cell}","€1,00","1,00 ₽",,,,`),
    );
    const lines = errorOf(mapHistory(rows, { year: 2025, month: bad.length })).split('\n');
    expect(lines).toEqual(bad.map((_, i) => `Row ${i + 2} (2025-0${i + 1}): USD is not an amount`));
  });

  it('reads the shapes the sheet types: a sign, a currency, grouped digits, kopecks', () => {
    const rows = sheet(
      'января 2025,"-$1 259,80","-€130,00","-13 500,00 ₽",,,,',
      'февраля 2025,"$0,00","€1234,5","450\u00a0000,00\u00a0₽",,,,',
    );
    expect(
      mapHistory(rows, { year: 2025, month: 2 })
        ._unsafeUnwrap()
        .map((m) => m.totals.map((t) => t.amount)),
    ).toEqual([
      ['-1259.80', '-130', '-13500'],
      ['0', '1234.5', '450000'],
    ]);
  });

  it('keeps the content of an unreadable total out of the message', () => {
    const rows = sheet(`января 2025,"${DIGITS_CELL}","€1,00","1,00 ₽",,,,`);
    const message = errorOf(mapHistory(rows, { year: 2025, month: 1 }));
    expect(message).toBe('Row 2 (2025-01): USD is not an amount');
    expect(message).not.toMatch(DIGITS_TRACE);
  });

  it('keeps the content of a cell that is not a month out of the message', () => {
    const rows = sheet('"1 234 567,00","$1,00","€1,00","1,00 ₽",,,,');
    const message = errorOf(mapHistory(rows, { year: 2025, month: 10 })).split('\n')[0]!;
    expect(message).toMatch(/^Row 2: .*Месяц\/Год/);
    expect(message).not.toContain('1 234');
  });

  it('keeps the unreadable amount itself out of the message', () => {
    const rows = sheet('октября 2025,"$1 234,56 или $1 300,00","€1,00","1,00 ₽",,,,');
    const message = errorOf(mapHistory(rows, { year: 2025, month: 10 }));
    expect(message).toMatch(/^Row 2 \(2025-10\): USD/);
    expect(message).not.toContain('1 234');
  });

  it('refuses a comment longer than the 500 characters a Snapshot keeps', () => {
    const fits = sheet(`октября 2025,"$1,00","€1,00","1,00 ₽",,,,${'ё'.repeat(500)}`);
    expect(mapHistory(fits, { year: 2025, month: 10 }).isOk()).toBe(true);
    const long = sheet(`октября 2025,"$1,00","€1,00","1,00 ₽",,,,${'ё'.repeat(501)}`);
    expect(errorOf(mapHistory(long, { year: 2025, month: 10 }))).toMatch(
      /^Row 2 \(2025-10\): .*500/,
    );
  });

  it('fails when the sheet ends before the month named as the last', () => {
    const rows = sheet('октября 2025,"$1,00","€1,00","1,00 ₽",,,,');
    const message = errorOf(mapHistory(rows, { year: 2025, month: 11 }));
    expect(message).toContain('2025-11');
    expect(message).toContain('2025-10');
  });

  it('fails without the header row or one of the columns it reads', () => {
    expect(errorOf(mapHistory(parseCsv('a,b\n1,2'), { year: 2025, month: 10 }))).toContain(
      'Месяц/Год',
    );
    const noRub = parseCsv(
      ['Месяц/Год,USD,EUR,Комментарий', 'октября 2025,"$1,00","€1,00",'].join('\n'),
    );
    expect(errorOf(mapHistory(noRub, { year: 2025, month: 10 }))).toContain('RUB');
  });
});
