import { daysBetween, type IsoDate } from '@magermoney/domain';
import { todayIso } from '@/shared/dates/today';

/** Rates this many days old no longer pass for today's: a weekend's silence is normal, more is not. */
const STALE_AFTER = 2;

export const isStaleRate = (date: IsoDate): boolean => daysBetween(date, todayIso()) >= STALE_AFTER;
