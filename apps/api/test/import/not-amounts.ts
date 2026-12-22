/**
 * Cells that are not amounts, shared by every mapper's tests so that one list
 * says what the one rule refuses. The loose parser kept only digits, commas,
 * points and minus signs, so each of these read as a number or as an empty
 * cell: formula errors, «нет данных», a word, an accounting negative, an
 * exponent, a lone dash.
 */
export const NOT_AMOUNTS = ['#DIV/0!', '#Н/Д', 'н/д', 'много', '(500,00)', '1,00E+06', '-'];

/**
 * A malformed cell full of digits. A message that quoted it would show an
 * amount; the loose parser refused this one and quoted it.
 */
export const DIGITS_CELL = '1 234,56,00';
/** Matches any trace of `DIGITS_CELL` in a message. */
export const DIGITS_TRACE = /1\s?234/;
