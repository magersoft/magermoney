import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed } from 'vue';
import { keepToday, localDay, todayIso, useToday } from '../src/shared/dates/today';
import { formatDate } from '../src/shared/dates/format';
import { isStaleRate } from '../src/modules/rates/domain';

/** The reader's own clock: the third argument is the hour where they are. */
const at = (day: string, time: string) => new Date(`${day}T${time}`);

let stop: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(at('2026-10-14', '23:50:00'));
  stop = keepToday();
});
afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** The app was away: its timers stood still, and only the clock went on. */
const wake = (when: Date, tell: () => void) => {
  vi.setSystemTime(when);
  tell();
};

describe('today', () => {
  it('is the day where the person is, on both sides of midnight in UTC', () => {
    for (const time of ['00:20:00', '12:00:00', '23:40:00']) {
      vi.setSystemTime(at('2026-10-14', time));
      expect(todayIso()).toBe('2026-10-14');
      expect(localDay(new Date().toISOString())).toBe('2026-10-14');
    }
  });

  it('turns at midnight on an open screen', () => {
    const shown = computed(() => todayIso());
    expect(shown.value).toBe('2026-10-14');
    vi.advanceTimersByTime(9 * 60_000);
    expect(shown.value).toBe('2026-10-14');
    vi.advanceTimersByTime(61_000);
    expect(shown.value).toBe('2026-10-15');
    expect(useToday().value).toBe('2026-10-15');
    /* And at the next one. */
    vi.advanceTimersByTime(24 * 3_600_000);
    expect(shown.value).toBe('2026-10-16');
  });

  it.each([
    ['the page is shown again', () => document.dispatchEvent(new Event('visibilitychange'))],
    ['the page comes out of the back-forward cache', () => dispatchEvent(new Event('pageshow'))],
    ['the window is focused', () => dispatchEvent(new Event('focus'))],
  ])('is looked at when %s', (_, tell) => {
    const shown = computed(() => todayIso());
    expect(shown.value).toBe('2026-10-14');
    wake(at('2026-10-17', '09:00:00'), tell);
    expect(shown.value).toBe('2026-10-17');
    /* The next midnight is counted from the day it woke on. */
    vi.advanceTimersByTime(15 * 3_600_000 + 1_000);
    expect(shown.value).toBe('2026-10-18');
  });

  it('is never behind for the one who asks, whether or not anything has told of the new day', () => {
    vi.setSystemTime(at('2026-10-20', '08:00:00'));
    expect(todayIso()).toBe('2026-10-20');
  });

  it('is what a date without its year and an old rate are told by', () => {
    vi.setSystemTime(at('2026-12-31', '23:59:30'));
    document.dispatchEvent(new Event('visibilitychange'));
    const said = computed(() => formatDate('2026-10-14', 'en'));
    const stale = computed(() => isStaleRate('2026-12-30'));
    expect([said.value, stale.value]).toEqual(['Oct 14', false]);
    vi.advanceTimersByTime(31_000);
    expect([said.value, stale.value]).toEqual(['Oct 14, 2026', true]);
  });

  it('stops with the app', () => {
    stop();
    expect(vi.getTimerCount()).toBe(0);
  });
});
