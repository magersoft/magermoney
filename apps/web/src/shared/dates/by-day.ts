import type { IsoDate } from '@magermoney/domain';

/** Keep the journal's order, including the order of entries within a day. */
export function byDay<T>(entries: readonly T[], dayOf: (entry: T) => IsoDate) {
  const days = new Map<IsoDate, T[]>();
  for (const entry of entries) {
    const day = dayOf(entry);
    const rows = days.get(day);
    if (rows) rows.push(entry);
    else days.set(day, [entry]);
  }
  return days;
}
