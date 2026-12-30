/**
 * Moments come as ISO strings in UTC, from the database to the microsecond and
 * from the places that go through `Date` to the millisecond only. As plain text
 * the shorter one of the same millisecond comes last, for `Z` is after a digit.
 */
const whole = (at: string): string => {
  const [seconds, part = ''] = at.replace('Z', '').split('.') as [string, string?];
  return `${seconds}.${part.padEnd(6, '0')}`;
};

/** Whether `a` is after `b`; two of one moment are not. */
export const isLater = (a: string, b: string): boolean => whole(a) > whole(b);
