import { describe, expect, it } from 'vitest';
import type { BalanceEntryDto } from '@magermoney/contracts';
import {
  accountPeriod,
  firstDays,
  foldConfirmations,
  movementDays,
} from '../src/modules/accounts/application/account-period.js';

/**
 * Entries are written at local noon on purpose: the screen groups movements by
 * the day the owner lived through, and a UTC midnight would land on the day
 * before in half the world's time zones.
 */
const at = (year: number, month: number, day: number, hour = 12) =>
  new Date(year, month - 1, day, hour).toISOString();

let n = 0;
const entry = (amount: string, recordedAt: string, over: Partial<BalanceEntryDto> = {}) =>
  ({
    id: `e${(n += 1)}`,
    accountId: 'a',
    amount,
    recordedAt,
    origin: 'manual',
    transferId: null,
    inflowId: null,
    note: null,
    ...over,
  }) satisfies BalanceEntryDto;

/* The journal as the API hands it over: newest first. */
const journal = [
  entry('1500', at(2026, 9, 20), { origin: 'transfer', transferId: 't1' }),
  entry('1700', at(2026, 9, 20, 9), { origin: 'inflow', inflowId: 'i1', note: 'Аванс' }),
  entry('1000', at(2026, 9, 5)),
  entry('900', at(2026, 8, 28)),
];

describe('accountPeriod', () => {
  it('reads every entry of the month as the movement it made against the one before it', () => {
    const p = accountPeriod(journal, '2026-09-11');
    expect(p.days.map((d) => d.day)).toEqual(['2026-09-20', '2026-09-05']);
    expect(p.days[0]?.movements.map((m) => m.delta)).toEqual(['-200', '700']);
    expect(p.days[0]?.subtotal).toBe('500');
    expect(p.days[1]?.movements.map((m) => m.delta)).toEqual(['100']);
    expect(p.count).toBe(3);
  });

  it.each([
    ['a', 'b'],
    ['b', 'a'],
  ])('takes entries of one moment as the API has put them, whatever their ids: %s, %s', (x, y) => {
    const moment = at(2026, 9, 20);
    const p = accountPeriod(
      [
        entry('970', moment, { id: x, origin: 'transfer', transferId: 't2' }),
        entry('980', moment, { id: y, origin: 'transfer', transferId: 't1' }),
        entry('1000', at(2026, 9, 5)),
      ],
      '2026-09-11',
    );
    expect(p.days[0]?.movements.map((m) => m.delta)).toEqual(['-10', '-20']);
    expect(p.closing).toBe('970');
    expect(p.outgoing).toBe('30');
  });

  it('tells the entry a Spend began with from the ones that corrected it, and a deleted Spend from both', () => {
    const spent = (id: string | null) => ({ bySpend: true as const, spendId: id });
    const p = accountPeriod(
      [
        entry('940', at(2026, 9, 24), spent(null)),
        entry('950', at(2026, 9, 23), spent('s1')),
        entry('940', at(2026, 9, 22), spent('s1')),
        entry('970', at(2026, 9, 21), spent('s2')),
        entry('1000', at(2026, 9, 5)),
        entry('900', at(2026, 8, 28)),
      ],
      '2026-09-11',
    );
    expect(p.days.flatMap((d) => d.movements).map((m) => [m.origin, m.delta, m.spend])).toEqual([
      ['spend', '-10', { id: null, is: 'deleted' }],
      ['spend', '10', { id: 's1', is: 'changed' }],
      ['spend', '-30', { id: 's1', is: 'spend' }],
      ['spend', '-30', { id: 's2', is: 'spend' }],
      ['manual', '100', undefined],
    ]);
    expect(p.byOrigin.map((s) => s.origin)).toEqual(['manual', 'spend']);
  });

  it('never takes an entry of a Spend for a person who looked and found the same', () => {
    const p = accountPeriod(
      [
        entry('1000', at(2026, 9, 6), { bySpend: true, spendId: 's1' }),
        entry('1000', at(2026, 9, 5)),
      ],
      '2026-09-11',
    );
    expect(p.days.map((d) => d.movements[0]?.confirms)).toEqual([false, false]);
  });

  it('counts what came in and what went out apart, and the turnover as their sum', () => {
    const p = accountPeriod(journal, '2026-09-11');
    expect(p.incoming).toBe('800');
    expect(p.outgoing).toBe('200');
    expect(p.turnover).toBe('1000');
    expect(p.net).toBe('600');
  });

  it('splits the turnover by where the movement came from, largest slice first', () => {
    const p = accountPeriod(journal, '2026-09-11');
    expect(p.byOrigin.map((s) => [s.origin, s.amount])).toEqual([
      ['inflow', '700'],
      ['transfer', '200'],
      ['manual', '100'],
    ]);
    expect(p.byOrigin[0]?.value).toBe(700);
  });

  it('takes the first entry an account ever had as the money arriving on it', () => {
    const p = accountPeriod(journal, '2026-08-15');
    expect(p.days[0]?.movements.map((m) => m.delta)).toEqual(['900']);
    expect(p.incoming).toBe('900');
  });

  it('keeps an entry that declared the same balance again: it happened, it moved nothing', () => {
    const p = accountPeriod(
      [
        entry('1000', at(2026, 9, 7)),
        entry('1000', at(2026, 9, 5)),
        entry('1000', at(2026, 8, 20)),
      ],
      '2026-09-11',
    );
    expect(p.count).toBe(2);
    expect(p.turnover).toBe('0');
    expect(p.byOrigin).toEqual([]);
  });

  it('holds nothing when the month does, and says whether the journal itself is empty', () => {
    expect(accountPeriod(journal, '2026-07-11').count).toBe(0);
    expect(accountPeriod(journal, '2026-07-11').turnover).toBe('0');
    expect(accountPeriod([], '2026-09-11').count).toBe(0);
  });

  it('reads the journal in date order however it arrives', () => {
    const shuffled = [journal[2], journal[0], journal[3], journal[1]] as BalanceEntryDto[];
    expect(accountPeriod(shuffled, '2026-09-11').days[0]?.subtotal).toBe('500');
  });
});

describe('movementDays', () => {
  it('narrows the list to one origin and re-adds the subtotals from what is left', () => {
    const p = accountPeriod(journal, '2026-09-11');
    const days = movementDays(p, 'inflow');
    expect(days.map((d) => d.day)).toEqual(['2026-09-20']);
    expect(days[0]?.movements.map((m) => m.delta)).toEqual(['700']);
    expect(days[0]?.subtotal).toBe('700');
  });

  it('hands back every day when nothing is picked', () => {
    const p = accountPeriod(journal, '2026-09-11');
    expect(movementDays(p, null)).toEqual(p.days);
  });
});

describe('what the month did to the balance', () => {
  it('is exactly the difference between the balance it began with and the one it ended with', () => {
    const p = accountPeriod(journal, '2026-09-11');
    expect([p.opening, p.closing, p.net]).toEqual(['900', '1500', '600']);
  });

  it('begins at nothing for the month the account was opened in', () => {
    const p = accountPeriod(journal, '2026-08-15');
    expect([p.opening, p.closing, p.net]).toEqual(['0', '900', '900']);
  });

  it('stands still through a month nobody wrote anything in', () => {
    const p = accountPeriod(journal, '2026-10-15');
    expect([p.opening, p.closing, p.net]).toEqual(['1500', '1500', '0']);
  });
});

describe('firstDays', () => {
  const days = accountPeriod(
    [
      entry('5', at(2026, 9, 20)),
      entry('4', at(2026, 9, 20, 9)),
      entry('3', at(2026, 9, 12)),
      entry('2', at(2026, 9, 8)),
      entry('1', at(2026, 9, 5)),
    ],
    '2026-09-11',
  ).days;
  const taken = (count: number) => firstDays(days, count).map((d) => d.day.slice(-2));

  it('takes whole days until there are enough operations', () => {
    expect(taken(1)).toEqual(['20']);
    expect(taken(3)).toEqual(['20', '12']);
    expect(taken(9)).toEqual(['20', '12', '08', '05']);
  });

  it('never leaves a single operation behind a button', () => {
    expect(taken(4)).toEqual(['20', '12', '08', '05']);
  });
});

describe('foldConfirmations', () => {
  const rows = (entries: BalanceEntryDto[]) =>
    foldConfirmations(accountPeriod(entries, '2026-09-11').days).map((d) => [
      d.day.slice(-2),
      d.movements.map((m) => [m.id, m.delta, m.confirmed]),
    ]);
  const same = (day: number, hour = 12, over: Partial<BalanceEntryDto> = {}) =>
    entry('1000', at(2026, 9, day, hour), over);
  const before = entry('1000', at(2026, 8, 20));

  it('makes one line of confirmations in a row, on the day of the newest and leading to it', () => {
    const [a, b, c] = [same(20), same(20, 9), same(7)];
    expect(rows([a, b, c, before])).toEqual([
      ['20', [[a.id, '0', { times: 3, first: '2026-09-07' }]]],
    ]);
    expect(rows([a, before])).toEqual([['20', [[a.id, '0', { times: 1, first: '2026-09-20' }]]]]);
  });

  it('starts another one after an operation, whatever it was', () => {
    const [a, b] = [same(20), same(18)];
    const back = entry('1000', at(2026, 9, 15), { origin: 'transfer', transferId: 't' });
    const out = entry('900', at(2026, 9, 14));
    const [c, d] = [same(12), same(10)];
    expect(rows([a, b, back, out, c, d, before])).toEqual([
      ['20', [[a.id, '0', { times: 2, first: '2026-09-18' }]]],
      ['15', [[back.id, '100', undefined]]],
      ['14', [[out.id, '-100', undefined]]],
      ['12', [[c.id, '0', { times: 2, first: '2026-09-10' }]]],
    ]);
  });

  it('keeps apart what a filter by origin would bring together', () => {
    const [a, c] = [same(20), same(12)];
    const back = entry('1000', at(2026, 9, 15), { origin: 'transfer', transferId: 't' });
    const out = entry('900', at(2026, 9, 14), { origin: 'transfer', transferId: 'u' });
    const days = foldConfirmations(accountPeriod([a, back, out, c, before], '2026-09-11').days);
    expect(movementDays({ days }, 'manual').map((d) => d.movements.length)).toEqual([1, 1]);
  });

  it('leaves the owner’s own words a line of their own', () => {
    const [a, noted, c] = [same(20), same(18, 12, { note: 'Сверено с банком' }), same(12)];
    expect(rows([a, noted, c, before]).map(([, m]) => m?.[0])).toEqual([
      [a.id, '0', { times: 1, first: '2026-09-20' }],
      [noted.id, '0', { times: 1, first: '2026-09-18' }],
      [c.id, '0', { times: 1, first: '2026-09-12' }],
    ]);
  });

  it('does not take for one a first balance of zero, nor an operation of the app itself', () => {
    expect(rows([entry('0', at(2026, 9, 5))])[0]?.[1]).toEqual([
      [expect.any(String), '0', undefined],
    ]);
    const inflow = same(5, 12, { origin: 'inflow', inflowId: 'i' });
    expect(rows([inflow, before])).toEqual([['05', [[inflow.id, '0', undefined]]]]);
  });

  it('changes nothing of what the month adds up to', () => {
    const p = accountPeriod([same(20), same(7), before], '2026-09-11');
    const kept = structuredClone(p);
    foldConfirmations(p.days);
    expect(p).toEqual(kept);
    expect([p.count, p.kinds, p.closing, p.net]).toEqual([2, 1, '1000', '0']);
  });
});
