/**
 * Only the last four digits of a card are ever kept, but a card also has fields
 * of free text, and a whole number can be typed into one of them. The rule is
 * here once, for the form that refuses it, the contract that refuses it again
 * and the screens that show an account made before either did.
 */

/** The shortest card number there is. A year or a version in a card's name is far from it. */
const CARD_NUMBER_DIGITS = 12;

const digitsOf = (text: string): string => text.replace(/\D/g, '');

/** Whether a text holds as many digits as a card number, however they are spaced. */
export const holdsCardNumber = (text: string): boolean =>
  digitsOf(text).length >= CARD_NUMBER_DIGITS;

/** The same text with a card number down to its last four digits: «Visa •• 1234». */
export const maskCardNumber = (text: string): string =>
  holdsCardNumber(text) ? text.replace(/\d.*\d/s, `•• ${digitsOf(text).slice(-4)}`) : text;
