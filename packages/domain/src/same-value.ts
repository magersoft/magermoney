import Decimal from 'decimal.js';

/** What a person writes in words: «1.0» is not «1» here. */
const WORDS = new Set([
  'name',
  'categoryName',
  'displayName',
  'bank',
  'note',
  'comment',
  'cardLast4',
]);
const DECIMAL = /^-?\d+(\.\d+)?$/;
const MOMENT = /^\d{4}-\d{2}-\d{2}T/;

/**
 * Whether two values of a field say the same, though they are not written the
 * same: the database pads an amount to its scale, trims a name, sorts the pay
 * days and writes a moment in UTC. Archived is archived, at whatever moment.
 */
export function sameValue(field: string, a: unknown, b: unknown): boolean {
  if (field === 'targetRule') {
    // JSONB can return the same flat rule in a different key order.
    const keys = ['kind', 'months', 'sourceId', 'percent'];
    return JSON.stringify(a ?? null, keys) === JSON.stringify(b ?? null, keys);
  }
  if (field === 'archivedAt')
    return (a ?? null) === null ? (b ?? null) === null : (b ?? null) !== null;
  if (typeof a === 'string' && typeof b === 'string') {
    if (WORDS.has(field)) return a.trim() === b.trim();
    if (DECIMAL.test(a) && DECIMAL.test(b)) return new Decimal(a).eq(b);
    if (MOMENT.test(a) && MOMENT.test(b)) return Date.parse(a) === Date.parse(b);
    return a === b;
  }
  if (Array.isArray(a) && Array.isArray(b)) return written(a) === written(b);
  return (a ?? null) === (b ?? null);
}

/** A list of days is a set; a list of currencies has an order the person chose. */
const written = (list: unknown[]): string =>
  JSON.stringify(
    list.every((x) => typeof x === 'number') ? [...new Set(list)].sort((x, y) => x - y) : list,
  );
