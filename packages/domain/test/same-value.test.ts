import { describe, expect, it } from 'vitest';
import { sameValue } from '../src/index.js';

describe('sameValue', () => {
  it.each([
    ['an amount padded to its scale', 'amount', '300', '300.00000000'],
    [
      'a moment in another zone',
      'recordedAt',
      '2026-09-01T03:00:00+03:00',
      '2026-09-01T00:00:00.000Z',
    ],
    ['a name with a space after it', 'name', 'Rent ', 'Rent'],
    ['the days in another order', 'payDays', [20, 5, 5], [5, 20]],
    ['the same currencies', 'reportingCurrencies', ['USD', 'EUR'], ['USD', 'EUR']],
    ['nothing written two ways', 'note', undefined, null],
    ['the same day', 'targetDate', '2026-09-01', '2026-09-01'],
    ['the same answer', 'isPinned', true, true],
    ['archived at another moment', 'archivedAt', '2026-09-01T00:00:00Z', '2026-09-02T00:00:00Z'],
    ['not archived', 'archivedAt', null, undefined],
  ])('%s is the same', (_, field, a, b) => {
    expect(sameValue(field, a, b)).toBe(true);
    expect(sameValue(field, b, a)).toBe(true);
  });

  it.each([
    ['another amount', 'amount', '300', '300.01'],
    ['an amount that parts in the eighth sign', 'amount', '0.00100001', '0.00100002'],
    ['a small amount and another', 'amount', '0.001', '0.002'],
    ['another moment', 'recordedAt', '2026-09-01T00:00:00Z', '2026-09-01T00:00:01Z'],
    ['another name', 'name', '1', '1.0'],
    ['other days', 'payDays', [5], [5, 20]],
    ['the currencies in another order', 'reportingCurrencies', ['USD', 'EUR'], ['EUR', 'USD']],
    ['nothing and something', 'targetDate', null, '2026-09-01'],
    ['no and nothing', 'isPinned', false, null],
    ['archived and not', 'archivedAt', '2026-09-01T00:00:00Z', null],
    ['an amount and a list', 'amount', '1', ['1']],
  ])('%s is not', (_, field, a, b) => {
    expect(sameValue(field, a, b)).toBe(false);
    expect(sameValue(field, b, a)).toBe(false);
  });
});

it('compares a formula after the database reordered its fields', () => {
  expect(
    sameValue('targetRule', { months: 3, kind: 'expenses' }, { kind: 'expenses', months: 3 }),
  ).toBe(true);
  expect(
    sameValue('targetRule', { months: 3, kind: 'expenses' }, { kind: 'expenses', months: 4 }),
  ).toBe(false);
  expect(sameValue('targetRule', undefined, null)).toBe(true);
  expect(sameValue('targetRule', null, { kind: 'expenses', months: 3 })).toBe(false);
});
