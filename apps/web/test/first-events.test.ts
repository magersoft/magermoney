import { describe, expect, it } from 'vitest';
import type { UpcomingDay } from '../src/modules/dashboard/application/build-dashboard.js';
import { countEvents, firstEvents } from '../src/modules/dashboard/application/first-events.js';

const day = (date: string, n: number) =>
  ({
    date,
    events: Array.from({ length: n }, (_, i) => ({ refId: `${date}-${i}` })),
  }) as never as UpcomingDay;

describe('the first events of what is next', () => {
  it('are counted by events, so one full day does not open the whole list', () => {
    const shown = firstEvents([day('2026-01-01', 9), day('2026-01-02', 3)], 4);
    expect(shown).toHaveLength(1);
    expect(countEvents(shown)).toBe(4);
  });

  it('cut the last day short where the count ends', () => {
    const shown = firstEvents([day('a', 1), day('b', 2), day('c', 3)], 4);
    expect(shown.map((d) => d.events.length)).toEqual([1, 2, 1]);
  });

  it('are all of them when a button would hide only one', () => {
    expect(countEvents(firstEvents([day('a', 5)], 4))).toBe(5);
    expect(firstEvents([], 4)).toEqual([]);
  });
});
