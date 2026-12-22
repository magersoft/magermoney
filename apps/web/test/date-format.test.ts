import { describe, expect, it } from 'vitest';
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
  it('prints dates for the locale', () => {
    expect(formatDate('2026-09-11T12:00:00.000Z', 'ru')).toMatch(/11\.09\.2026/);
    expect(formatDate('2026-09-11T12:00:00.000Z', 'en')).toMatch(/Sep 11, 2026/);
    expect(formatDateTime('2026-09-11T12:00:00.000Z', 'en')).toMatch(/2026/);
  });

  it('formats a calendar date as that day, whatever the zone', () => {
    expect(formatDay('2026-09-10', 'ru')).toBe('10.09.2026');
    expect(formatDay('2026-09-10', 'en')).toBe('Sep 10, 2026');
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

  it('drops the year from a day that already sits under its month', () => {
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
