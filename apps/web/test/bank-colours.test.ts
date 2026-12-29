import { expect, it } from 'vitest';
import { BANK_FILLS, GRAPHITE, ACCOUNT_COLORWAY_FILLS } from '@magermoney/ui';
import { bankColours } from '../src/modules/accounts/domain/bank-colours';

function entry(i: number, bank = 'Bank ' + i, kind: 'cash' | 'card' = 'card') {
  return {
    id: String(i),
    bank,
    kind,
    colorway: null,
    firstBalance: { createdAt: new Date(i * 1000).toISOString(), amount: '1' },
    archivedAt: i === 2 ? '2026-11-02' : null,
  };
}

it('keeps the first 12 colours including archived banks, in order of arrival', () => {
  const first = Array.from({ length: 12 }, (_, i) => entry(i));
  const colours = bankColours(first);
  expect(new Set(first.map((a) => colours.bank(a.bank))).size).toBe(12);
  const changed = first.map((a) => ({
    ...a,
    bank: a.id === '2' ? 'Renamed' : a.bank,
    archivedAt: null,
    isPinned: true,
    sortOrder: 20 - Number(a.id),
    currency: 'GBP',
  }));
  const next = bankColours([...changed, entry(13, 'Renamed'), entry(14)].reverse());
  for (const [i, a] of changed.entries()) {
    expect(colours.account(a.id)).toEqual(BANK_FILLS[i]);
    expect(next.account(a.id)).toEqual(BANK_FILLS[i]);
  }
  expect(next.account('14')).toEqual(BANK_FILLS[0]);
  expect(next.account('13')).toEqual(BANK_FILLS[2]);
});
it('keeps cash and missing banks out of the rotation and only paints the chosen account', () => {
  const colours = bankColours([
    entry(0, ' '),
    entry(1, 'cash', 'cash'),
    entry(2, 'cash'),
    { ...entry(3, ' É '), colorway: 'red' as const },
    entry(4, 'e\u0301', 'cash'),
  ]);
  for (const id of ['0', '1', '2']) expect(colours.account(id)).toEqual(GRAPHITE);
  expect(colours.bank('é')).toEqual(BANK_FILLS[0]);
  expect(colours.account('3')).toEqual(ACCOUNT_COLORWAY_FILLS.red);
  expect(colours.account('4')).toEqual(BANK_FILLS[0]);
  expect(colours.bank('new', 'cash')).toEqual(GRAPHITE);
  expect(colours.bank('new', 'card')).toEqual(BANK_FILLS[1]);
});
it('settles ties by the first account id and puts banks without dates last', () => {
  const colours = bankColours([
    { ...entry(1, 'A'), firstBalance: null },
    entry(2, 'C'),
    { ...entry(2, 'B'), id: '3' },
  ]);
  expect(['C', 'B', 'A'].map((name) => colours.bank(name))).toEqual(BANK_FILLS.slice(0, 3));
});

it('orders banks without balances by normalised name even when ids run the other way', () => {
  const colours = bankColours([
    { ...entry(1, 'Beta'), firstBalance: null },
    { ...entry(2, 'alpha'), firstBalance: null },
    entry(3, 'Zulu'),
  ]);
  expect(['Zulu', 'alpha', 'Beta'].map((name) => colours.bank(name))).toEqual(
    BANK_FILLS.slice(0, 3),
  );
});

it('keeps imported banks in place when all first balances have the same timestamp', () => {
  const imported = ['Alpha', 'Bay', 'Cove', 'Bay'].map((bank, i) => ({
    ...entry(i, bank),
    firstBalance: entry(0).firstBalance,
  }));
  const renamed = imported
    .map((a) => ({ ...a, bank: a.bank === 'Bay' ? 'Zeta' : a.bank }))
    .reverse();
  const after = bankColours(renamed);
  const before = bankColours(imported);
  for (const a of imported) expect(after.account(a.id)).toEqual(before.account(a.id));
});

it('uses the instant, even for an older record without milliseconds', () => {
  const first = {
    ...entry(1, 'Zulu'),
    firstBalance: { amount: '0', createdAt: '2026-04-04T12:00:00Z' },
  };
  const next = {
    ...entry(2, 'Alpha'),
    firstBalance: { amount: '0', createdAt: '2026-04-04T12:00:00.001Z' },
  };
  expect(bankColours([next, first]).account(first.id)).toEqual(BANK_FILLS[0]);
});
