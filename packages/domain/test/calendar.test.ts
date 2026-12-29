import { describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  clampDay,
  compareMonths,
  daysBetween,
  daysInMonth,
  firstDayOf,
  firstOfMonth,
  lastDayOf,
  lastOfMonth,
  mondayOf,
  monthKey,
  monthOf,
  monthsTouching,
  parseIso,
  parseMonthKey,
  splitPeriod,
  toIso,
} from '../src/index.js';

describe('calendar', () => {
  it('parses and formats an ISO date', () => {
    expect(parseIso('2026-09-17')).toEqual({ year: 2026, month: 9, day: 17 });
    expect(toIso(2026, 9, 7)).toBe('2026-09-07');
    expect(toIso(987, 1, 1)).toBe('0987-01-01');
  });
  it('knows the length of every month, leap years included', () => {
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(daysInMonth(2100, 2)).toBe(28);
    expect(daysInMonth(2026, 4)).toBe(30);
    expect(daysInMonth(2026, 12)).toBe(31);
  });
  it('clamps a day beyond the month onto its last day', () => {
    expect(clampDay(2026, 2, 31)).toBe('2026-02-28');
    expect(clampDay(2028, 2, 30)).toBe('2028-02-29');
    expect(clampDay(2026, 9, 10)).toBe('2026-09-10');
  });
  it('adds days across month and year boundaries', () => {
    expect(addDays('2026-09-17', 0)).toBe('2026-09-17');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2026-09-17', 62)).toBe('2026-11-18');
  });
  it('counts whole days between two dates, across a DST change too', () => {
    expect(daysBetween('2026-09-17', '2026-09-17')).toBe(0);
    expect(daysBetween('2026-09-17', '2026-09-25')).toBe(8);
    expect(daysBetween('2026-09-25', '2026-09-17')).toBe(-8);
    expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2);
    expect(daysBetween('2026-01-01', '2027-01-01')).toBe(365);
  });
  it('finds the Monday of a week, on a Monday and on a Sunday too', () => {
    expect(mondayOf('2026-12-28')).toBe('2026-12-28');
    expect(mondayOf('2027-01-03')).toBe('2026-12-28');
    expect(mondayOf('2027-01-01')).toBe('2026-12-28');
  });

  it('finds the first and the last day of a month', () => {
    expect(firstOfMonth('2026-02-17')).toBe('2026-02-01');
    expect(lastOfMonth('2026-02-17')).toBe('2026-02-28');
    expect(lastOfMonth('2026-12-01')).toBe('2026-12-31');
  });
  it('lists every month an inclusive range touches', () => {
    expect(monthsTouching('2026-09-17', '2026-09-30')).toEqual([{ year: 2026, month: 9 }]);
    expect(monthsTouching('2026-11-30', '2027-02-01')).toEqual([
      { year: 2026, month: 11 },
      { year: 2026, month: 12 },
      { year: 2027, month: 1 },
      { year: 2027, month: 2 },
    ]);
    expect(monthsTouching('2026-09-18', '2026-09-17')).toEqual([]);
  });
});

describe('months', () => {
  it('takes the month of a date', () => {
    expect(monthOf('2026-12-07')).toEqual({ year: 2026, month: 12 });
    expect(monthOf('2027-01-31')).toEqual({ year: 2027, month: 1 });
  });
  it('steps months forward and back across a year boundary', () => {
    expect(addMonths({ year: 2026, month: 12 }, 1)).toEqual({ year: 2027, month: 1 });
    expect(addMonths({ year: 2027, month: 1 }, -1)).toEqual({ year: 2026, month: 12 });
    expect(addMonths({ year: 2026, month: 11 }, 0)).toEqual({ year: 2026, month: 11 });
    expect(addMonths({ year: 2026, month: 3 }, 25)).toEqual({ year: 2028, month: 4 });
    expect(addMonths({ year: 2026, month: 3 }, -15)).toEqual({ year: 2024, month: 12 });
  });
  it('compares months by sign, across a year too', () => {
    expect(Math.sign(compareMonths({ year: 2026, month: 12 }, { year: 2027, month: 1 }))).toBe(-1);
    expect(compareMonths({ year: 2026, month: 11 }, { year: 2026, month: 11 })).toBe(0);
    expect(Math.sign(compareMonths({ year: 2027, month: 1 }, { year: 2026, month: 12 }))).toBe(1);
    expect(Math.sign(compareMonths({ year: 2026, month: 2 }, { year: 2026, month: 10 }))).toBe(-1);
  });
  it('writes a month as YYYY-MM and reads it back', () => {
    expect(monthKey({ year: 2026, month: 11 })).toBe('2026-11');
    expect(monthKey({ year: 987, month: 1 })).toBe('0987-01');
    expect(parseMonthKey('2026-11')).toEqual({ year: 2026, month: 11 });
    expect(parseMonthKey('2026-01')).toEqual({ year: 2026, month: 1 });
  });
  it('refuses a month key that is not a real month', () => {
    expect(parseMonthKey('2026-13')).toBeNull();
    expect(parseMonthKey('2026-00')).toBeNull();
    expect(parseMonthKey('2026-1')).toBeNull();
    expect(parseMonthKey('2026-11-01')).toBeNull();
    expect(parseMonthKey('')).toBeNull();
  });
  it('finds the first and the last day of a month, leap February included', () => {
    expect(firstDayOf({ year: 2026, month: 11 })).toBe('2026-11-01');
    expect(lastDayOf({ year: 2028, month: 2 })).toBe('2028-02-29');
    expect(lastDayOf({ year: 2026, month: 2 })).toBe('2026-02-28');
    expect(lastDayOf({ year: 2026, month: 12 })).toBe('2026-12-31');
  });
  it('cuts a period into pieces of at most the given number of days, both ends counted', () => {
    expect(splitPeriod('2026-01-01', '2026-01-10', 4)).toEqual([
      { from: '2026-01-01', to: '2026-01-04' },
      { from: '2026-01-05', to: '2026-01-08' },
      { from: '2026-01-09', to: '2026-01-10' },
    ]);
    expect(splitPeriod('2026-01-01', '2026-01-08', 4)).toEqual([
      { from: '2026-01-01', to: '2026-01-04' },
      { from: '2026-01-05', to: '2026-01-08' },
    ]);
    // 400 days counted from both ends is one piece, 401 are two.
    expect(splitPeriod('2026-01-01', addDays('2026-01-01', 399), 400)).toHaveLength(1);
    expect(splitPeriod('2026-01-01', addDays('2026-01-01', 400), 400)).toEqual([
      { from: '2026-01-01', to: addDays('2026-01-01', 399) },
      { from: addDays('2026-01-01', 400), to: addDays('2026-01-01', 400) },
    ]);
  });
  it('gives one day as one piece and an inverted period as none', () => {
    expect(splitPeriod('2026-03-05', '2026-03-05', 400)).toEqual([
      { from: '2026-03-05', to: '2026-03-05' },
    ]);
    expect(splitPeriod('2026-03-06', '2026-03-05', 400)).toEqual([]);
  });
});

import { payoutWindow } from '../src/index.js';
it('reads the same receipts for a suggested payout and a reminder', () => {
  expect(payoutWindow('2026-01-01', '2026-01-01')).toEqual({
    from: '2025-12-01',
    to: '2026-01-31',
  });
  expect(payoutWindow('2026-02-01', '2026-12-01')).toEqual({
    from: '2026-01-01',
    to: '2026-03-31',
  });
});
