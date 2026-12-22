import { err, ok, type Result } from 'neverthrow';
import { Decimal, type YearMonth } from '@magermoney/domain';

/**
 * What an amount cell of the owner's sheets looks like: an optional minus and
 * currency sign, digits grouped by spaces, kopecks after a comma, an optional
 * ₽ — "2 100 675,19", "-$1 259,80", "$-5,00", "€9 100,50", "450 000,00 ₽".
 * Nothing else is an amount: not a formula error («#DIV/0!», «#Н/Д»), «н/д»,
 * a word, a lone dash, an accounting negative «(500,00)», an exponent
 * «1,00E+06», a typographic minus or a decimal point. A space is a plain or a
 * no-break one: a line break or a tab joins two cells' worth, not one amount.
 */
const SHEET_AMOUNT =
  /^(?:-?[$€]?|[$€]-)\d{1,3}(?:[ \u00a0\u202f]?\d{3})*(?:,\d+)?(?:[ \u00a0\u202f]?₽)?$/u;

/**
 * "2 100 675,19", "$1 259,80", "0,00" → "2100675.19", "1259.80", "0". A cell
 * of any other shape (see `SHEET_AMOUNT`), an empty one included → null. The
 * shape is checked before a single character is dropped: dropping first is
 * how «#DIV/0!» once read as 0 and «(500,00)» as +500.
 */
export function parseRuNumber(raw: string): string | null {
  const cell = raw.trim();
  if (!SHEET_AMOUNT.test(cell)) return null;
  const [int, frac] = cell.replace(/[^\d,-]/g, '').split(',') as [string, string | undefined];
  const cleanInt = int.replace(/^(-?)0+(?=\d)/, '$1');
  if (frac === undefined || /^0+$/.test(frac)) return cleanInt;
  return `${cleanInt}.${frac}`;
}

/**
 * One amount cell by the one rule every mapper reads amounts with: ok(null)
 * when it is empty — what an empty cell means is each mapper's call — ok(the
 * amount) when it holds one, and an error when it holds anything else. The
 * error carries nothing of the cell, so no message can quote an amount.
 */
export function readAmount(raw: string): Result<string | null, 'not an amount'> {
  if (raw.trim() === '') return ok(null);
  const amount = parseRuNumber(raw);
  return amount === null ? err('not an amount') : ok(amount);
}

/**
 * The amount cells of one row under `columns`, each read by `readAmount`. The
 * error names the row and every column that holds something other than an
 * amount, and never what it holds: "Row 7: USD is not an amount; RUB is not an amount".
 */
export function readRowAmounts<C extends string>(
  line: number,
  columns: readonly C[],
  cellOf: (column: C) => string,
): Result<Record<C, string | null>, string> {
  const amounts = {} as Record<C, string | null>;
  const bad: C[] = [];
  for (const column of columns) {
    const amount = readAmount(cellOf(column));
    if (amount.isErr()) bad.push(column);
    else amounts[column] = amount.value;
  }
  if (bad.length > 0)
    return err(`Row ${line}: ${bad.map((c) => `${c} is not an amount`).join('; ')}`);
  return ok(amounts);
}

/**
 * "15%", "7,5 %" → "0.15", "0.075"; an empty cell → "0". Digits, kopecks
 * after a comma, then the sign: a cell without "%" (is a bare «0,13» 13 % or
 * 0.13 %?), a sign or a currency, a formula error and anything outside [0, 1) → null.
 */
export function parsePercent(raw: string): string | null {
  const cell = raw.trim();
  if (cell === '') return '0';
  const m = /^(\d+(?:,\d+)?)\s?%$/u.exec(cell);
  const n = m ? parseRuNumber(m[1]!) : null;
  if (n === null) return null;
  const v = new Decimal(n).div(100);
  return v.gte(0) && v.lt(1) ? v.toFixed() : null;
}

/** "23.01.2025" → "2025-01-23". A date the calendar does not have (31.02) → null. */
export function parseRuDate(raw: string): string | null {
  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(raw.trim());
  if (!m) return null;
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
}

const RU_GENITIVE_MONTHS = [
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

/**
 * "июня 2023" → { year: 2023, month: 6 }: the genitive month name the sheet
 * types, then a four-digit year. Case and spacing do not matter; a nominative
 * "июнь 2023" or anything else → null.
 */
export function parseRuMonth(raw: string): YearMonth | null {
  const m = /^(\p{L}+) (\d{4})$/u.exec(raw.replace(/\s+/g, ' ').trim().toLowerCase());
  if (!m) return null;
  const index = RU_GENITIVE_MONTHS.indexOf(m[1]!);
  return index < 0 ? null : { year: Number(m[2]), month: index + 1 };
}
