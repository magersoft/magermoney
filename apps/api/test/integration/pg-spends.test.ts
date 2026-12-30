import { describe, expect, it } from 'vitest';
import { asUser, newDbUser, sql } from './helpers.js';

type Id = { id: string };
type Row = Record<string, string | null>;

const insert = async (user: string, table: string, row: Row) => {
  const [created] = await asUser(
    user,
    (tx) => tx<Id[]>`insert into ${tx(table)} ${tx(row)} returning id`,
  );
  return created!.id;
};

async function person() {
  const user = await newDbUser('spends');
  const account = (name: string) =>
    insert(user, 'accounts', {
      user_id: user,
      name,
      bank: 'Example',
      country: 'US',
      currency: 'USD',
      kind: 'bank_account',
    });
  const first = await account('First');
  const other = await account('Other');
  const budget = await insert(user, 'budgets', {
    user_id: user,
    name: 'Books',
    monthly_limit: '50',
    currency: 'USD',
    active_from: '2026-01-01',
  });
  const spend = {
    user_id: user,
    account_id: first,
    way: 'debit',
    amount: '1.000000000000000001',
    currency: 'USD',
    account_amount: '1.000000000000000001',
    budget_id: budget,
    budget_amount: '1.000000000000000001',
    spent_on: '2026-02-01',
  };
  const entry = {
    user_id: user,
    account_id: first,
    amount: '9',
    recorded_at: '2026-02-02',
    origin: 'spend',
    spent: '1',
  };
  return { user, first, other, budget, spend, entry };
}

const check = { code: '23514' };
const foreignKey = { code: '23503' };
const denied = { code: '42501' };

describe('spends in Postgres', () => {
  it('keeps exact amounts and preserves the time chosen under the account lock', async () => {
    const { user, spend } = await person();
    const id = await insert(user, 'spends', spend);
    const [saved] = await sql`select amount, account_amount, budget_amount, created_at, known_at,
      updated_at from spends where id = ${id}`;
    expect(saved).toEqual({
      amount: spend.amount,
      accountAmount: spend.account_amount,
      budgetAmount: spend.budget_amount,
      createdAt: expect.any(Date),
      knownAt: expect.any(Date),
      updatedAt: expect.any(Date),
    });
    const [changed] = await sql`update spends set note = 'New' where id = ${id}
      returning updated_at > created_at as advanced`;
    expect(changed!.advanced).toBe(true);
    const [timed] = await sql`update spends set spent_on = '2026-02-02',
      updated_at = created_at + interval '1 minute 1 microsecond' where id = ${id}
      returning updated_at = created_at + interval '1 minute 1 microsecond' as exact`;
    expect(timed!.exact).toBe(true);
  });

  it.each(['amount', 'account_amount', 'budget_amount'])(
    'requires positive finite %s',
    async (field) => {
      const { user, spend } = await person();
      for (const bad of ['0', '-1', 'Infinity', '-Infinity', 'NaN']) {
        await expect(insert(user, 'spends', { ...spend, [field]: bad })).rejects.toMatchObject(
          check,
        );
      }
    },
  );

  it('requires both budget fields or neither, a known currency and one of three ways', async () => {
    const { user, spend } = await person();
    for (const change of [{ budget_id: null }, { budget_amount: null }, { way: 'unknown' }]) {
      await expect(insert(user, 'spends', { ...spend, ...change })).rejects.toMatchObject(check);
    }
    await expect(insert(user, 'spends', { ...spend, currency: 'ZZZ' })).rejects.toMatchObject(
      foreignKey,
    );
    for (const field of [
      'account_id',
      'amount',
      'currency',
      'account_amount',
      'spent_on',
      'way',
      'created_at',
      'known_at',
      'updated_at',
    ]) {
      await expect(insert(user, 'spends', { ...spend, [field]: null })).rejects.toMatchObject({
        code: '23502',
        column_name: field,
      });
    }
    for (const way of ['balance', 'counted', 'debit']) {
      expect(
        await insert(user, 'spends', { ...spend, way, budget_amount: null, budget_id: null }),
      ).toBeTruthy();
    }
  });

  it('only spend movements carry a signed finite nonzero spent and an optional link', async () => {
    const { user, spend, entry } = await person();
    const id = await insert(user, 'spends', spend);
    for (const spent of [null, '0', 'NaN', 'Infinity', '-Infinity']) {
      await expect(insert(user, 'balance_entries', { ...entry, spent })).rejects.toMatchObject(
        check,
      );
    }
    const manual = { ...entry, origin: 'manual', spent: null };
    expect(await insert(user, 'balance_entries', manual)).toBeTruthy();
    await expect(insert(user, 'balance_entries', { ...manual, spent: '1' })).rejects.toMatchObject(
      check,
    );
    await expect(
      insert(user, 'balance_entries', { ...manual, spend_id: id }),
    ).rejects.toMatchObject(check);
    expect(await insert(user, 'balance_entries', entry)).toBeTruthy();
  });

  it('keeps every movement intact except its link when a spend is deleted', async () => {
    const { user, spend, entry } = await person();
    const id = await insert(user, 'spends', spend);
    await insert(user, 'balance_entries', { ...entry, spend_id: id });
    await insert(user, 'balance_entries', {
      ...entry,
      spend_id: id,
      amount: '9.25',
      spent: '-0.25',
      recorded_at: '2026-02-03',
    });
    const movements = () =>
      sql`select * from balance_entries where user_id = ${user} order by recorded_at`;
    const before = await movements();
    expect(before.map((row) => [row.spendId, row.spent])).toEqual([
      [id, '1'],
      [id, '-0.25'],
    ]);
    await asUser(user, (tx) => tx`delete from spends where id = ${id}`);
    expect(await movements()).toEqual(before.map((row) => ({ ...row, spendId: null })));
  });

  it('allows all four operations only for the owner, checking both sides of updates', async () => {
    const a = await person();
    const b = await person();
    const id = await insert(a.user, 'spends', a.spend);
    const movement = await insert(a.user, 'balance_entries', { ...a.entry, spend_id: id });
    for (const [table, key] of [
      ['spends', id],
      ['budgets', a.budget],
      ['accounts', a.first],
      ['balance_entries', movement],
    ] as const) {
      const read = (user: string) =>
        asUser(user, (tx) => tx`select id from ${tx(table)} where id = ${key}`);
      expect(await read(a.user)).toEqual([{ id: key }]);
      expect(await read(b.user)).toEqual([]);
    }
    await expect(insert(b.user, 'spends', a.spend)).rejects.toMatchObject(denied);
    expect(
      await asUser(
        b.user,
        (tx) => tx`update spends set note = 'Other' where id = ${id} returning id`,
      ),
    ).toEqual([]);
    expect(
      await asUser(b.user, (tx) => tx`delete from spends where id = ${id} returning id`),
    ).toEqual([]);
    const free = await insert(a.user, 'spends', a.spend);
    await expect(
      asUser(a.user, (tx) => tx`update spends set ${tx(b.spend)} where id = ${free}`),
    ).rejects.toMatchObject(denied);
    expect(
      await asUser(
        a.user,
        (tx) => tx`update spends set note = 'Mine' where id = ${id} returning note`,
      ),
    ).toEqual([{ note: 'Mine' }]);
    expect(
      await asUser(a.user, (tx) => tx`delete from spends where id = ${free} returning id`),
    ).toEqual([{ id: free }]);
  });

  it('rejects links across owners or accounts on insert and update', async () => {
    const a = await person();
    const b = await person();
    const own = await insert(a.user, 'spends', a.spend);
    const foreign = await insert(b.user, 'spends', b.spend);
    const another = await insert(a.user, 'spends', { ...a.spend, account_id: a.other });
    async function rejects(table: string, row: Row, change: Row, constraint_name: string) {
      const id = await insert(a.user, table, row);
      const error = { ...foreignKey, constraint_name };
      await expect(insert(a.user, table, { ...row, ...change })).rejects.toMatchObject(error);
      await expect(
        asUser(a.user, (tx) => tx`update ${tx(table)} set ${tx(change)} where id = ${id}`),
      ).rejects.toMatchObject(error);
    }
    await rejects('spends', a.spend, { account_id: b.first }, 'spends_account_id_fkey');
    await rejects('spends', a.spend, { budget_id: b.budget }, 'spends_budget_id_fkey');
    const linked = { ...a.entry, spend_id: own };
    await rejects(
      'balance_entries',
      linked,
      { spend_id: foreign },
      'balance_entries_spend_id_fkey',
    );
    await rejects(
      'balance_entries',
      linked,
      { spend_id: another },
      'balance_entries_spend_id_fkey',
    );
    await rejects(
      'balance_entries',
      a.entry,
      { account_id: b.first },
      'balance_entries_account_id_fkey',
    );
  });

  it('keeps the account and requires explicit detachment before deleting a budget', async () => {
    const { user, first, budget, spend } = await person();
    const id = await insert(user, 'spends', spend);
    await expect(sql`delete from accounts where id = ${first}`).rejects.toMatchObject({
      ...foreignKey,
      constraint_name: 'spends_account_id_fkey',
    });
    await expect(sql`delete from budgets where id = ${budget}`).rejects.toMatchObject({
      ...foreignKey,
      constraint_name: 'spends_budget_id_fkey',
    });
    await sql`update spends set budget_id = null, budget_amount = null where id = ${id}`;
    expect(await sql`delete from budgets where id = ${budget} returning id`).toEqual([
      { id: budget },
    ]);
    expect(await sql`select id from spends where account_id = ${first}`).toEqual([{ id }]);
  });

  it('cascades profile deletion through all ways and their movements for that owner alone', async () => {
    const a = await person();
    const b = await person();
    for (const { user, spend, entry } of [a, b]) {
      for (const way of ['balance', 'counted', 'debit']) {
        const id = await insert(user, 'spends', { ...spend, way });
        if (way === 'debit') await insert(user, 'balance_entries', { ...entry, spend_id: id });
      }
    }
    const counts = async (user: string) =>
      Promise.all(
        ['spends', 'balance_entries', 'accounts', 'budgets'].map(
          async (table) => (await sql`select id from ${sql(table)} where user_id = ${user}`).length,
        ),
      );
    expect(await counts(a.user)).toEqual([3, 1, 2, 1]);
    await sql`delete from auth.users where id = ${a.user}`;
    expect(await counts(a.user)).toEqual([0, 0, 0, 0]);
    expect(await counts(b.user)).toEqual([3, 1, 2, 1]);
  });
});
