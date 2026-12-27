import { describe, expect, it } from 'vitest';
import { closableMonth, parseMonthKey } from '@magermoney/domain';
import { demoData } from '../e2e/support/demo-data';

/** A quiet day, the first and the last of a month, and a new year: the plan counts back from today. */
const DAYS = ['2026-12-27', '2026-12-01', '2027-01-01', '2027-03-31'];

describe.each(DAYS)('demo data on %s', (today) => {
  const data = demoData(today);

  it('has 8–10 accounts in 5–6 currencies, crypto among them', () => {
    const currencies = new Set(data.accounts.map((a) => a.input.currency));
    expect(data.accounts.length).toBeGreaterThanOrEqual(8);
    expect(data.accounts.length).toBeLessThanOrEqual(10);
    expect(currencies.size).toBeGreaterThanOrEqual(5);
    expect(currencies.size).toBeLessThanOrEqual(6);
    expect(currencies).toContain('BTC');
  });

  it('closes at least six months in a row and leaves last month to close', () => {
    expect(data.closes.length).toBeGreaterThanOrEqual(6);
    const months = [...data.legacy, ...data.closes].map((s) => ({
      month: parseMonthKey(s.month)!,
    }));
    const last = closableMonth(months, today)!;
    expect(`${last.year}-${last.month}`).toBe(
      today.startsWith('2026-12') ? '2026-11' : today.startsWith('2027-01') ? '2026-12' : '2027-2',
    );
  });

  it('gives every close a balance of every account', () => {
    for (const close of data.closes)
      expect(Object.keys(close.balances).sort()).toEqual(data.accounts.map((a) => a.key).sort());
  });

  it('dates nothing in the future', () => {
    const days = [
      ...data.closes.map((c) => c.takenOn),
      ...data.inflows.map((i) => i.receivedOn),
      ...data.recent.map((e) => e.on),
    ];
    expect(days.filter((d) => d > today)).toEqual([]);
  });

  it('keeps the recent entries after the last close and in order', () => {
    const lastClose = data.closes.at(-1)!.takenOn;
    const days = data.recent.map((e) => e.on);
    expect(days).toEqual([...days].sort());
    expect(days[0]! > lastClose).toBe(true);
  });

  it('writes every amount as an exact decimal string', () => {
    const amounts = [
      ...data.closes.flatMap((c) => Object.values(c.balances)),
      ...data.inflows.map((i) => i.amount),
      ...data.legacy.flatMap((l) => l.totals.map(([, amount]) => amount)),
    ];
    expect(amounts.filter((a) => !/^-?\d+(\.\d+)?$/.test(a))).toEqual([]);
  });
});
