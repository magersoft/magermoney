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
