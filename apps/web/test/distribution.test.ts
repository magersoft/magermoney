import { describe, expect, it } from 'vitest';
import { markReplayed } from '@/shared/api/replayed';
import {
  canAsk,
  activeBudgets,
  allocation,
  revisedFall,
  toggleAmount,
} from '@/modules/accounts/application/distribution';

const a = { id: 'a', isSpending: true, archivedAt: null };
const other = { ...a, id: 'b' };
const entry = { version: '3', accountId: 'a', fell: '120' };
describe('asking after a balance', () => {
  it('uses the active spending accounts, falling back to all active ones', () => {
    const unmarked = { ...a, isSpending: false };
    const archived = { ...other, archivedAt: '2026-01-01' };
    expect(canAsk(entry, [a, other])).toBe(true);
    expect(canAsk(entry, [unmarked, other])).toBe(false);
    expect(canAsk(entry, [unmarked, archived])).toBe(true);
    expect(canAsk(entry, [{ ...a, archivedAt: '2026-01-01' }])).toBe(false);
    expect(canAsk(entry, [])).toBe(false);
  });
  it('only considers an original positive fall from the server', () => {
    for (const fell of [null, undefined, '0', '-1'])
      expect(canAsk({ ...entry, fell }, [a])).toBe(false);
    expect(canAsk('parked', [a])).toBe(false);
    const repeated = { ...entry };
    markReplayed(repeated);
    expect(canAsk(repeated, [a])).toBe(false);
  });
  it('uses the day of the statement and includes both ends of a budget', () => {
    const on = '2026-12-30';
    const b = { activeFrom: on, activeTo: on };
    expect(
      activeBudgets(
        [b, { ...b, activeFrom: '2026-12-31', activeTo: null }, { ...b, activeTo: '2026-12-29' }],
        on,
      ),
    ).toEqual([b]);
  });
});
it('allocates only the difference and toggles one whole row', () => {
  const rows = { food: '80', other: '', taxi: '0' };
  expect(allocation('120', rows)).toEqual({
    rows: [{ budgetId: 'food', amount: '80' }],
    total: '80',
    left: '40',
    over: false,
  });
  expect(toggleAmount('120', rows, 'other')).toBe('40');
  expect(toggleAmount('120', rows, 'food')).toBe('');
  expect(allocation('120.00', { food: '120.01' })).toMatchObject({ left: '0.01', over: true });
  expect(toggleAmount('120', { food: '120.01' }, 'other')).toBe('');
  expect(allocation('120', { a: '119.99', b: '0.01' })).toMatchObject({ left: '0', over: false });
});

it('keeps the exact difference after another device edits the latest balance', () => {
  expect(revisedFall('1412.90', '1312.90')).toBe('100');
  expect(revisedFall('1200000000000.00000000023', '1.00000000001')).toBe(
    '1199999999999.00000000022',
  );
  expect(revisedFall('10', '10.00')).toBeNull();
  expect(revisedFall('10', '11')).toBeNull();
});
