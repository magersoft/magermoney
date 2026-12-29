import { it, expect } from 'vitest';
import { CurrencyRegistry, Money, RateTable, goalPace, goalReached } from '@magermoney/domain';
import type { AccountDto } from '@magermoney/contracts';
import { acc } from './fixtures/income-mount';
import { progressOf } from '../src/modules/goals/application/use-goal-progress';
import { allocatedMonths } from '../src/modules/goals/application/use-goal-outlook';
import { connected, splitOf } from '../src/modules/goals/application/funding';
const registry = CurrencyRegistry.sample();
const currency = registry.get('USD')._unsafeUnwrap();
const table = new RateTable('2026-03-01', [], registry);
const first = {
  id: 'a',
  name: 'A',
  icon: null,
  color: null,
  target: Money.of(150, currency),
  targetDate: null,
  achievedAt: null,
  archivedAt: null,
  sortOrder: 0,
};
const next = { ...first, id: 'b', name: 'B', sortOrder: 1 };
const accounts = [
  acc('s', 'USD', { balance: '300', goalId: 'a', goalIds: ['a', 'b'] }),
  acc('p', 'USD', { balance: '50', goalId: 'a' }),
] as AccountDto[];
it('recomputes funded shares and achievement as a live target grows', () => {
  const progress = (goal: typeof first, all = [goal, next]) =>
    progressOf(goal, accounts, table, registry, splitOf(all, accounts, table, registry))!;
  expect(progress(first).funded.toString()).toBe('150');
  expect(progress(next, [first, next]).funded.toString()).toBe('200');
  expect(goalReached(progress(first))).toBe(true);
  const grown = { ...first, target: Money.of(400, currency) };
  expect(goalReached(progress(grown))).toBe(false);
  expect(progress(next, [grown, next]).funded.toString()).toBe('0');
  expect(progress(next, [first, { ...next, sortOrder: -1 }]).funded.toString()).toBe('150');
});
it('replays the split each month including exclusive accounts, and leaves incomplete history incomplete', () => {
  const journals = [
    ['200', '300', '350'],
    ['50', '100'],
  ].map((values, i) => ({
    currency,
    entries: values.map((amount, index) => ({ amount, day: '2026-0' + (index + 1 + i) + '-01' })),
  }));
  const actual = allocatedMonths(
    next,
    [first, next],
    accounts,
    journals,
    table,
    registry,
    [1, 2, 3].map((month) => ({ year: 2026, month })),
  );
  expect(actual[0]!.complete).toBe(false);
  expect(actual.slice(1).map((m) => m.total?.toString())).toEqual(['200', '300']);
  expect(goalPace(actual)).toMatchObject({ growth: Money.of(100, currency) });
});
it('needs journals of earlier competitors only, regardless of how new the next account is', () => {
  const rows = [...accounts, acc('young', 'USD', { goalId: next.id }) as AccountDto];
  expect(connected(first.id, rows, [first, next]).map((a) => a.id)).toEqual(['s', 'p']);
  expect(connected(next.id, rows, [first, next]).map((a) => a.id)).toEqual(['s', 'p', 'young']);
});

it('keeps the middle goal independent of the last claimant’s young private account', () => {
  const last = { ...next, id: 'c', sortOrder: 2 };
  const rows = [
    { ...accounts[0]!, goalIds: ['a', 'b', 'c'] },
    accounts[1]!,
    acc('young', 'USD', { goalId: last.id }) as AccountDto,
  ];
  expect(connected(next.id, rows, [last, next, first]).map((a) => a.id)).toEqual(['s', 'p']);
  expect(connected(last.id, rows, [last, next, first]).map((a) => a.id)).toEqual([
    's',
    'p',
    'young',
  ]);
});
