import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  CurrencyRegistry,
  Money,
  addDays,
  addMonths,
  closableMonth,
  closeWindow,
  compareMonths,
  firstDayOf,
  monthOf,
  upcomingClose,
  type Snapshot,
  type YearMonth,
} from '../src/index.js';

const reg = CurrencyRegistry.sample();
const USD = reg.get('USD')._unsafeUnwrap();
const START: YearMonth = { year: 2023, month: 6 };
const month = fc.integer({ min: 0, max: 60 }).map((n) => addMonths(START, n));

const legacyAt = (m: YearMonth, takenOn: string | null): Snapshot => ({
  id: `l-${m.year}-${m.month}`,
  month: m,
  kind: 'legacy',
  takenOn,
  totals: [Money.of('1', USD)],
  comment: null,
});
const closedAt = (m: YearMonth, takenOn: string): Snapshot => ({
  id: `c-${m.year}-${m.month}`,
  month: m,
  kind: 'closed',
  takenOn,
  balances: [],
  rates: [],
  plannedOutgoUsd: null,
  comment: null,
});

describe('snapshot properties', () => {
  it('windows of consecutive closes tile the timeline: each starts the day after the last one ended', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 40 }),
        fc.array(fc.integer({ min: 0, max: 60 }), { minLength: 2, maxLength: 12 }),
        fc.boolean(),
        (firstDay, gaps, startsLegacy) => {
          // non-decreasing close days, same-day closes included (a gap of 0)
          const takenOn: string[] = [];
          let d = addDays('2026-01-10', firstDay);
          for (const g of gaps) {
            d = addDays(d, g);
            takenOn.push(d);
          }
          const chain = takenOn.map((t, i) =>
            i === 0 && startsLegacy
              ? legacyAt(addMonths(START, i), t)
              : closedAt(addMonths(START, i), t),
          );
          for (let i = 1; i < chain.length; i++) {
            const window = closeWindow(chain[i - 1]!, chain[i]!.month, takenOn[i]!);
            const before = closeWindow(chain[i - 2] ?? null, chain[i - 1]!.month, takenOn[i - 1]!);
            expect(window.from).toBe(addDays(before.to, 1));
            expect(window.to).toBe(takenOn[i]);
          }
        },
      ),
    );
  });

  it('closableMonth is never the current or a future month, never one with a Snapshot, and always the one after the latest', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(month, fc.boolean()), { maxLength: 8 }),
        fc.integer({ min: -2, max: 3 }),
        fc.integer({ min: 0, max: 27 }),
        (picked, monthsAfter, dayOfMonth) => {
          const snapshots = picked.map(([m, isLegacy]) =>
            isLegacy ? legacyAt(m, null) : closedAt(m, '2023-06-01'),
          );
          const latest = snapshots.reduce<YearMonth | null>(
            (max, s) => (max === null || compareMonths(s.month, max) > 0 ? s.month : max),
            null,
          );
          // today sits around the latest Snapshot, so the month boundary comes up often
          const today = addDays(firstDayOf(addMonths(latest ?? START, monthsAfter)), dayOfMonth);
          const result = closableMonth(snapshots, today);
          /* One of the two is always told, and never both. */
          expect(upcomingClose(snapshots, today) === null).toBe(result !== null);
          const candidate = latest ? addMonths(latest, 1) : addMonths(monthOf(today), -1);
          if (result === null) {
            expect(compareMonths(candidate, monthOf(today))).toBeGreaterThanOrEqual(0);
            return;
          }
          expect(compareMonths(result, monthOf(today))).toBeLessThan(0);
          expect(snapshots.some((s) => compareMonths(s.month, result) === 0)).toBe(false);
          expect(result).toEqual(candidate);
        },
      ),
    );
  });
});
