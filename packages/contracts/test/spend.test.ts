import { expect, it } from 'vitest';
import {
  BalanceEntryDtoSchema,
  AccountDtoSchema,
  SpendsPageSchema,
  SpendsQuerySchema,
  CreateSpendInputSchema,
  SpendsFromBalanceInputSchema,
  UpdateSpendInputSchema,
  MovedBySchema,
} from '../src/index.js';

const id = 'a0000000-0000-4000-8000-000000000001';
const entry = { id, version: '5' };
const seen = { current: entry, stated: null };
const quick = {
  accountId: id,
  amount: '1',
  currency: 'USD',
  spentOn: '2026-03-04',
  way: 'debit',
  seen,
};

it('binds a quick spend to both seen records and leaves its account fixed', () => {
  expect(CreateSpendInputSchema.parse(quick)).toMatchObject(quick);
  for (const patch of [
    { seen: undefined },
    { seen: { current: entry } },
    { amount: '0' },
    { way: 'balance' },
    { spentOn: '2026-02-31' },
  ]) {
    expect(CreateSpendInputSchema.safeParse({ ...quick, ...patch }).success).toBe(false);
  }
  expect(UpdateSpendInputSchema.safeParse({ accountId: id }).success).toBe(false);
  expect(UpdateSpendInputSchema.safeParse({ way: 'balance' }).success).toBe(false);
});
it('requires a versioned balance and a nonempty distribution in its currency', () => {
  const row = { budgetId: id, amount: '2' };
  expect(
    SpendsFromBalanceInputSchema.parse({ entry, spentOn: quick.spentOn, rows: [row] }).rows,
  ).toEqual([row]);
  for (const rows of [[], [{ ...row, amount: '0' }], [{ ...row, currency: 'EUR' }]]) {
    expect(
      SpendsFromBalanceInputSchema.safeParse({ entry, spentOn: quick.spentOn, rows }).success,
    ).toBe(false);
  }
});
it('reads old balance answers and keeps spend details without changing the old kinds', () => {
  const recordedAt = '2026-01-02T10:00:00.000Z';
  const manual = {
    id,
    accountId: id,
    amount: '10',
    origin: 'manual',
    recordedAt,
    transferId: null,
    inflowId: null,
    note: null,
  };
  expect(BalanceEntryDtoSchema.parse(manual)).toEqual(manual);
  const movement = { bySpend: true, spendId: null, spent: '-2' };
  expect(BalanceEntryDtoSchema.parse({ ...manual, ...movement })).toMatchObject(movement);
  expect(
    MovedBySchema.parse({
      ...movement,
      kind: 'balance',
      amount: '2',
      edited: false,
      name: null,
      cameAt: recordedAt,
      recordedAt,
      receivedOn: null,
    }),
  ).toMatchObject(movement);
});

it('accepts cached accounts without a spend flag and opaque page cursors', () => {
  const hints = AccountDtoSchema.pick({ hasSpends: true });
  expect(hints.parse({})).toEqual({});
  expect(hints.parse({ hasSpends: false })).toEqual({ hasSpends: false });
  const page = { items: [], next: 'c3BlbmQx' };
  expect(SpendsPageSchema.parse(page)).toEqual(page);
  expect(SpendsQuerySchema.parse({ before: page.next })).toMatchObject({ before: page.next });
  expect(SpendsPageSchema.parse({ ...page, next: null }).next).toBeNull();
  expect(SpendsPageSchema.safeParse({ items: [] }).success).toBe(false);
  expect(SpendsQuerySchema.safeParse({ before: '' }).success).toBe(false);
});
