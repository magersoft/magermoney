import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  formatDate,
  formatDateTime,
  formatDay,
  formatDayAndMonth,
  formatMonth,
  formatMonthIn,
  formatTime,
  fromLocalInputKeeping,
  toLocalInput,
} from '../src/shared/dates/format.js';

describe('date formatting', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it.each([
    ['America/Los_Angeles', '31 декабря 2025, 16:15', 'Dec 31, 2025'],
    ['Asia/Tokyo', '1 января, 09:15', 'Jan 1'],
  ])('keeps the calendar day and shows the local instant in %s', (zone, local, day) => {
    vi.stubEnv('TZ', zone);
    vi.setSystemTime(new Date('2026-06-01T12:00:00Z'));
    const instant = '2026-01-01T00:15:00Z';
    expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(zone);
    expect(formatDate('2026-01-01', 'ru')).toBe('1 января');
    expect(formatDay('2025-12-31', 'en')).toBe('Dec 31, 2025');
    expect(formatDayAndMonth('2025-12-31', 'ru')).toBe('31 декабря 2025');
    expect(formatMonth('2026-01-01', 'en')).toBe('January 2026');
    expect(formatDateTime(instant, 'ru')).toBe(local);
    expect(formatDate(instant, 'en')).toBe(day);
  });

  it('uses the year at the time of display', () => {
    vi.setSystemTime(new Date(2026, 11, 31, 23, 59));
    expect(formatDay('2026-12-01', 'ru')).toBe('1 декабря');
    expect(formatDay('2027-01-01', 'en')).toBe('Jan 1, 2027');
    vi.setSystemTime(new Date(2027, 0, 1));
    expect(formatDay('2026-12-01', 'ru')).toBe('1 декабря 2026');
    expect(formatDay('2027-01-01', 'en')).toBe('Jan 1');
  });

  it('names a month, and starts it with a capital in both locales', () => {
    expect(formatMonth('2026-09-10', 'ru')).toBe('Сентябрь 2026');
    expect(formatMonth('2026-09-10', 'en')).toBe('September 2026');
  });

  it('names a month the way it follows «в», every month of the year', () => {
    const ru = Array.from({ length: 12 }, (_, i) =>
      formatMonthIn(`2026-${String(i + 1).padStart(2, '0')}-01`, 'ru'),
    );
    expect(ru).toEqual([
      'январе',
      'феврале',
      'марте',
      'апреле',
      'мае',
      'июне',
      'июле',
      'августе',
      'сентябре',
      'октябре',
      'ноябре',
      'декабре',
    ]);
    expect(formatMonthIn('2026-11-01', 'en')).toBe('November');
  });

  it('drops the year for dates in this year', () => {
    vi.setSystemTime(new Date(2026, 8, 1));
    expect(formatDayAndMonth('2026-09-10', 'ru')).toBe('10 сентября');
    expect(formatDayAndMonth('2026-09-10', 'en')).toBe('Sep 10');
  });

  it('prints the time an entry was recorded at, in the zone it is read in', () => {
    const noon = new Date(2026, 8, 10, 14, 32).toISOString();
    expect(formatTime(noon, 'ru')).toBe('14:32');
    expect(formatTime(noon, 'en')).toMatch(/2:32/);
  });
});

describe('a datetime-local field that opened on an exact instant', () => {
  const exact = '2026-09-11T05:00:30.250Z';

  it('still means that instant, seconds and all, while it shows its minute', () => {
    expect(fromLocalInputKeeping(toLocalInput(exact), exact)).toBe(exact);
  });

  it('means the minute it shows once the person moved it', () => {
    const moved = '2026-09-11T10:15';
    expect(fromLocalInputKeeping(moved, exact)).toBe(new Date(moved).toISOString());
  });

  it('means the minute it shows when it opened on nothing exact', () => {
    const local = toLocalInput(exact);
    expect(fromLocalInputKeeping(local, undefined)).toBe(new Date(local).toISOString());
  });
});
