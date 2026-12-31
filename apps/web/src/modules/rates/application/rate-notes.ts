import type { IsoDate } from '@magermoney/domain';
import { isStaleRate } from '../domain';
import { conversionRates, type RateDay } from './oldest-rate';

export interface RateGroup {
  date: IsoDate;
  codes: string[];
}

/** The oldest day and any other stale days, once each. A day shared with
 * the remainder names all the currencies that rely on it in the plan. */
export function rateNotes(
  rows: readonly RateDay[],
  codes: readonly string[],
  display: string,
  plan: readonly RateGroup[] = [],
): RateGroup[] {
  const groups: RateGroup[] = [];
  for (const { base, date } of conversionRates(rows, codes, display)) {
    const last = groups.at(-1);
    if (last?.date === date) last.codes.push(base);
    else if (!last || isStaleRate(date)) groups.push({ date, codes: [base] });
  }
  return groups.map((group) => plan.find((p) => p.date === group.date) ?? group);
}

/**
 * What a second sum on the screen has to say after `told`, the notes above it:
 * every stale currency they have not named, whatever its day is, and the day of
 * a fresh one if it is not there yet.
 */
export function extraRateNotes(
  rows: readonly RateDay[],
  codes: readonly string[],
  display: string,
  told: readonly RateGroup[],
): RateGroup[] {
  const named = new Set(told.flatMap((group) => group.codes));
  return rateNotes(rows, codes, display)
    .map(({ date, codes }) => ({ date, codes: codes.filter((code) => !named.has(code)) }))
    .filter(
      ({ date, codes }) =>
        codes.length && (isStaleRate(date) || !told.some((group) => group.date === date)),
    );
}
