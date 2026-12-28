import { daysBetween, type IsoDate } from '@magermoney/domain';

/** Today in the API's own date format. The rate table is always dated. */
export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Rates this many days old no longer pass for today's: a weekend's silence is normal, more is not. */
const STALE_AFTER = 2;

export const isStaleRate = (date: IsoDate): boolean => daysBetween(date, todayIso()) >= STALE_AFTER;
