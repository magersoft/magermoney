import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AccountDto } from '@magermoney/contracts';
import { balanceAge, isOld, oldBalances } from '../src/modules/accounts/application/balance-age.js';
import { localDay } from '../src/shared/dates/today.js';
import { acc } from './fixtures/income-mount.js';

const NOW = '2026-12-28';
const at = (id: string, declared: string | null | undefined, over: object = {}) =>
  acc(id, 'USD', {
    balanceRecordedAt: declared ?? null,
    balanceDeclaredAt: declared,
    ...over,
  }) as unknown as AccountDto;
const ids = (accounts: AccountDto[]) => oldBalances(accounts, NOW).map((a) => a.id);

afterEach(() => vi.unstubAllEnvs());

describe('how old a balance is', () => {
  it('counts from the day its owner wrote it down, and is old from the thirtieth day', () => {
    expect(balanceAge(at('a', '2026-12-28T08:00:00.000Z'), NOW)).toBe(0);
    expect(balanceAge(at('a', '2026-11-29T08:00:00.000Z'), NOW)).toBe(29);
    expect(isOld(at('a', '2026-11-29T08:00:00.000Z'), NOW)).toBe(false);
    expect(balanceAge(at('a', '2026-11-28T08:00:00.000Z'), NOW)).toBe(30);
    expect(isOld(at('a', '2026-11-28T08:00:00.000Z'), NOW)).toBe(true);
  });

  it('is not made younger by a transfer or an inflow, which nobody checked it with', () => {
    const moved = at('a', '2026-10-01T08:00:00.000Z', {
      balanceRecordedAt: '2026-12-27T08:00:00.000Z',
    });
    expect(balanceAge(moved, NOW)).toBe(88);
    expect(isOld(moved, NOW)).toBe(true);
  });

  it('goes by the last entry in a list saved before the two were told apart', () => {
    const saved = at('a', undefined, { balanceRecordedAt: '2026-12-20T08:00:00.000Z' });
    expect(balanceAge(saved, NOW)).toBe(8);
  });

  it('has no days for a balance nobody has written, which is old all the same', () => {
    expect(balanceAge(at('a', null), NOW)).toBeNull();
    expect(isOld(at('a', null), NOW)).toBe(true);
  });

  /* A server that is ahead of this clock must not give «−1 day». */
  it('is never below zero', () => {
    expect(balanceAge(at('a', '2026-12-29T23:00:00.000Z'), NOW)).toBe(0);
  });

  it.each([
    // 01:00 on the 28th in Almaty is still the 27th in UTC: it was written today.
    ['Asia/Almaty', '2026-12-27T20:00:00.000Z', '2026-12-28T04:00:00.000Z', 0],
    // 23:00 on the 27th in New York is the 28th in UTC: by the morning it is yesterday's.
    ['America/New_York', '2026-12-28T04:00:00.000Z', '2026-12-28T14:00:00.000Z', 1],
    // The clocks go forward in between: still whole days.
    ['Europe/Lisbon', '2026-03-28T12:00:00.000Z', '2026-04-27T07:00:00.000Z', 30],
  ])('counts the days of the person’s own calendar: %s', (zone, written, now, days) => {
    vi.stubEnv('TZ', zone);
    expect(balanceAge(at('a', written), localDay(now))).toBe(days);
  });
});

describe('the accounts whose balance is old', () => {
  it('puts the longest left first and leaves out the fresh and the archived', () => {
    expect(
      ids([
        at('month', '2026-11-20T08:00:00.000Z'),
        at('fresh', '2026-12-20T08:00:00.000Z'),
        at('summer', '2026-07-01T08:00:00.000Z'),
        at('gone', '2026-01-01T08:00:00.000Z', { archivedAt: '2026-12-01T00:00:00.000Z' }),
        at('never', null),
      ]),
    ).toEqual(['never', 'summer', 'month']);
  });

  /* The order stays on the screen while amounts are hidden. */
  it('does not depend on what is on the accounts', () => {
    const rows = (balances: (string | null)[]) =>
      ['2026-11-01', '2026-07-01', '2026-10-01'].map((day, i) =>
        at(`a${i}`, `${day}T08:00:00.000Z`, { balance: balances[i] }),
      );
    expect(ids(rows(['1', '2', '3']))).toEqual(['a1', 'a2', 'a0']);
    expect(ids(rows(['-900', null, '0']))).toEqual(['a1', 'a2', 'a0']);
  });

  it('keeps the owner’s order between equals', () => {
    const day = '2026-11-01T08:00:00.000Z';
    expect(ids([at('b', day), at('a', day)])).toEqual(['b', 'a']);
  });
});
