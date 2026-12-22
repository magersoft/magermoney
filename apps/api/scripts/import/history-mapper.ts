import { err, ok, type Result } from 'neverthrow';
import {
  addMonths,
  compareMonths,
  LEGACY_CURRENCIES,
  monthKey,
  type YearMonth,
} from '@magermoney/domain';
import { ImportError } from './accounts-mapper.js';
import { cellOf, findBlock } from './block.js';
import { parseRuMonth, parseRuNumber } from './numbers.js';

/** One month of «История накоплений»: what becomes a legacy Snapshot. */
export interface MappedLegacyMonth {
  /** `YYYY-MM`. */
  month: string;
  /** USD, EUR and RUB, in that order, as the sheet typed them. */
  totals: { currency: (typeof LEGACY_CURRENCIES)[number]; amount: string }[];
  comment: string | null;
}

const MONTH = 'Месяц/Год';
const COMMENT = 'Комментарий';
/** `snapshots.comment` keeps at most this many characters. */
const COMMENT_LIMIT = 500;
/**
 * What the sheet's amount cells look like: "-$1 259,80", "€9 100,50",
 * "450 000,00 ₽". `parseRuNumber` alone drops every other character, so a
 * sheet error such as "#DIV/0!" would read as 0 and stay a total for good.
 */
const SHEET_AMOUNT = /^(?:-?[$€]?|[$€]-)\d{1,3}(?:\s?\d{3})*(?:,\d+)?(?:\s?₽)?$/u;

/**
 * The «История накоплений» block: a header row starting with «Месяц/Год»,
 * then a row per month, oldest first. Only the month, the three totals and
 * the comment are read; the «Сохранено» columns are differences the app
 * derives itself. Reading ends with the row of `until`, the last month the
 * owner wrote down, so the live row after it and the forecast rows are never
 * read at all. The months must follow one another without a gap or a repeat,
 * and every row that cannot be read is listed in one error, without the
 * amount it holds.
 */
export function mapHistory(
  rows: string[][],
  until: YearMonth,
): Result<MappedLegacyMonth[], ImportError> {
  const found = findBlock(rows, MONTH);
  if (found.isErr()) return err(found.error);
  const block = found.value;
  const missing = [...LEGACY_CURRENCIES, COMMENT].filter((c) => !block.columns.has(c));
  if (missing.length > 0)
    return err(
      new ImportError(
        `The "${MONTH}" block has no ${missing.map((c) => `"${c}"`).join(', ')} column`,
      ),
    );

  const out: MappedLegacyMonth[] = [];
  const problems: string[] = [];
  /** The last row whose month could be read; null after one that could not. */
  let previous: { month: YearMonth; row: number } | null = null;
  let lastRead: YearMonth | null = null;
  let reached = false;
  for (let i = block.headerRow + 1; i < rows.length; i++) {
    const row = rows[i]!;
    if (row.every((c) => c.trim() === '')) continue;
    const label = cellOf(block, row, MONTH);
    const month = parseRuMonth(label);
    if (month === null) {
      // The cell is not repeated: a shifted paste may have put an amount there.
      problems.push(`Row ${i + 1}: the "${MONTH}" cell is not a month such as «июня 2023»`);
      // The next row cannot be checked against a month nobody could read.
      previous = null;
      continue;
    }
    if (compareMonths(month, until) > 0) break;
    const key = monthKey(month);
    if (previous && compareMonths(month, previous.month) === 0)
      problems.push(`Row ${i + 1}: ${key} repeats row ${previous.row}`);
    else if (previous && compareMonths(month, addMonths(previous.month, 1)) !== 0)
      problems.push(
        `Row ${i + 1}: ${key} follows ${monthKey(previous.month)} of row ${previous.row}; months must follow one another`,
      );
    previous = { month, row: i + 1 };
    lastRead = month;

    const rowProblems: string[] = [];
    const totals: MappedLegacyMonth['totals'] = [];
    for (const currency of LEGACY_CURRENCIES) {
      const raw = cellOf(block, row, currency);
      const amount = SHEET_AMOUNT.test(raw) ? parseRuNumber(raw) : null;
      if (amount === null)
        rowProblems.push(`${currency} ${raw === '' ? 'is empty' : 'is not an amount'}`);
      else totals.push({ currency, amount });
    }
    const comment = cellOf(block, row, COMMENT);
    // Postgres counts characters, not UTF-16 units.
    if ([...comment].length > COMMENT_LIMIT)
      rowProblems.push(`the comment is longer than ${COMMENT_LIMIT} characters`);
    if (rowProblems.length > 0) problems.push(`Row ${i + 1} (${key}): ${rowProblems.join('; ')}`);
    else out.push({ month: key, totals, comment: comment === '' ? null : comment });

    if (compareMonths(month, until) === 0) {
      reached = true;
      break;
    }
  }
  if (!reached)
    problems.push(
      lastRead
        ? `The sheet has no row for ${monthKey(until)}; the last month it has before that is ${monthKey(lastRead)}`
        : `The sheet has no month up to ${monthKey(until)}`,
    );
  if (problems.length > 0) return err(new ImportError(problems.join('\n')));
  return ok(out);
}
