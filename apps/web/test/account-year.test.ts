import { describe, expect, it } from 'vitest';
import type { BalanceEntryDto } from '@magermoney/contracts';
import { accountYear } from '../src/modules/accounts/application/account-year.js';

let n = 0;
const entry = (day: string, amount: string): BalanceEntryDto =>
  ({
    id: `e${(n += 1)}`,
    accountId: 'a',
    amount,
    recordedAt: `${day}T12:00:00.000Z`,
    origin: 'manual',
    note: null,
  }) as BalanceEntryDto;

describe("an account's last twelve months", () => {
  it('ends with the month asked for and goes back a year', () => {
    const year = accountYear([], '2026-03-15');

    expect(year).toHaveLength(12);
    expect(year[0]!.month).toBe('2025-04-01');
    expect(year[11]!.month).toBe('2026-03-01');
  });

  it('gives a month the last balance declared in it, whatever order they came in', () => {
    const year = accountYear(
      [entry('2026-03-20', '300'), entry('2026-03-02', '100'), entry('2026-02-10', '50')],
      '2026-03-31',
    );

    expect(year.at(-1)!.balance).toBe('300');
    expect(year.at(-2)!.balance).toBe('50');
  });

  it.each([
    ['a', 'b'],
    ['b', 'a'],
  ])('ends a month with the one written last of its last moment: %s, %s', (x, y) => {
    const [last, before] = [entry('2026-03-20', '970'), entry('2026-03-20', '980')];
    const year = accountYear(
      [
        { ...last, id: x },
        { ...before, id: y },
      ],
      '2026-03-31',
    );

    expect(year.at(-1)!.balance).toBe('970');
  });

  it('carries a balance through a month nobody wrote in', () => {
    const year = accountYear([entry('2026-01-10', '80')], '2026-03-31');

    expect(year.slice(-3).map((m) => m.balance)).toEqual(['80', '80', '80']);
  });

  it('carries in a balance older than the year', () => {
    expect(accountYear([entry('2024-01-10', '80')], '2026-03-31')[0]!.balance).toBe('80');
  });

  it('tells a month before the first balance from a month at zero', () => {
    const year = accountYear([entry('2026-02-10', '0')], '2026-03-31');

    expect(year.at(-3)!.balance).toBeNull();
    expect(year.at(-2)!.balance).toBe('0');
  });

  it('gives every month its own number to be drawn by, a debt below zero', () => {
    const year = accountYear(
      [entry('2026-01-10', '-50'), entry('2026-02-10', '200'), entry('2026-03-10', '100')],
      '2026-03-31',
    );

    expect(year.slice(-4).map((m) => m.value)).toEqual([0, -50, 200, 100]);
  });
});
