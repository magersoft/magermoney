import Decimal from 'decimal.js';

/**
 * Adds and subtracts amounts that were already converted, keeping every
 * digit. Money rounds each operation to 40 significant digits, so adding a
 * small converted amount to a large one can drop the small one's tail, and
 * "Saved + Revaluation = capital change" would then miss by a digit far to
 * the right of the point. A precision this high is safe only because nothing
 * here divides: a sum needs no more digits than its terms already carry.
 *
 * Internal to the month model and to the sum of income, which divides outside
 * of it, once. Not exported from the package.
 */
const Exact = Decimal.clone({ precision: 1_000 });

export function exact(value: Decimal.Value): Decimal {
  return new Exact(value);
}

export function exactSum(values: Iterable<Decimal>): Decimal {
  let sum = exact(0);
  for (const v of values) sum = sum.plus(v);
  return sum;
}
