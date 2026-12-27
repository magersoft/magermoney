import type { UpcomingDay } from './build-dashboard';

export const countEvents = (days: readonly UpcomingDay[]): number =>
  days.reduce((n, d) => n + d.events.length, 0);

/**
 * The first `count` events with their days, cutting a day short when it holds
 * more: the list keeps its length on the first of the month, when everything
 * is due at once. Everything, when only one would be left behind the button.
 */
export function firstEvents(days: readonly UpcomingDay[], count: number): UpcomingDay[] {
  if (countEvents(days) <= count + 1) return [...days];
  const shown: UpcomingDay[] = [];
  let left = count;
  for (const day of days) {
    if (left <= 0) break;
    shown.push({ ...day, events: day.events.slice(0, left) });
    left -= day.events.length;
  }
  return shown;
}
