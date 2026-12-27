import type { IsoDate } from '@magermoney/domain';

/**
 * The day of the oldest rate a total rests on. The table's own date is its
 * newest row's, and a currency added today would make a month-old euro look
 * like this morning's. The dollar needs no rate: every one is kept to it.
 */
export function oldestRate(
  rows: readonly { base: string; date: IsoDate }[],
  codes: Iterable<string>,
): IsoDate | null {
  const day = new Map(rows.map((r) => [r.base, r.date]));
  let oldest: IsoDate | null = null;
  for (const code of codes) {
    const of = day.get(code);
    if (of && (!oldest || of < oldest)) oldest = of;
  }
  return oldest;
}
