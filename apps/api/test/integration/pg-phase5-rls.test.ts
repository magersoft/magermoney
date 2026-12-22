import { beforeAll, describe, expect, it } from 'vitest';
import { asUser, newDbUser, sql, usd } from './helpers.js';
import { PgAccountRepository } from '../../src/modules/accounts/infrastructure/pg-account-repository.js';

/** The four Snapshot tables, as spec §4 of phase 5 lays them out. */
describe('phase 5 snapshot tables', () => {
  let a: string;
  let b: string;
  let account: string;
  let snapshot: string;

  const insertSnapshot = async (userId: string, row: Record<string, unknown>) => {
    const [s] = await sql<{ id: string }[]>`
      insert into snapshots ${sql({ user_id: userId, ...row })} returning id`;
    return s!.id;
  };

  beforeAll(async () => {
    a = await newDbUser('p5');
    b = await newDbUser('p5');
    account = (await new PgAccountRepository(sql).create(a, usd('Main'))).id;
    snapshot = await insertSnapshot(a, {
      month: '2026-11-01',
      kind: 'closed',
      taken_on: '2026-12-12',
      planned_outgo_usd: '225.50',
    });
    await sql`insert into snapshot_balances (snapshot_id, user_id, account_id, amount, currency)
      values (${snapshot}, ${a}, ${account}, '100.25', 'USD')`;
    await sql`insert into snapshot_rates (snapshot_id, user_id, base, value_in_usd)
      values (${snapshot}, ${a}, 'EUR', '1.25')`;
    const legacy = await insertSnapshot(a, { month: '2026-10-01', kind: 'legacy' });
    await sql`insert into snapshot_totals (snapshot_id, user_id, currency, amount)
      values (${legacy}, ${a}, 'USD', '1000')`;
  });

  const TABLES = ['snapshots', 'snapshot_balances', 'snapshot_rates', 'snapshot_totals'] as const;

  it.each(TABLES)('%s: the owner reads their rows, another person reads none', async (table) => {
    const mine = await asUser(a, (tx) => tx`select user_id from ${tx(table)}`);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((r) => r.userId === a)).toBe(true);
    expect(await asUser(b, (tx) => tx`select 1 from ${tx(table)}`)).toHaveLength(0);
  });

  it.each(TABLES)('%s: another person can neither change nor delete those rows', async (table) => {
    const patch = table === 'snapshots' ? { comment: 'hijacked' } : { user_id: b };
    expect(
      await asUser(
        b,
        (tx) => tx`update ${tx(table)} set ${tx(patch)} where user_id = ${a} returning 1`,
      ),
    ).toHaveLength(0);
    expect(
      await asUser(b, (tx) => tx`delete from ${tx(table)} where user_id = ${a} returning 1`),
    ).toHaveLength(0);
    expect(await sql`select 1 from ${sql(table)} where user_id = ${a}`).not.toHaveLength(0);
  });

  it('refuses a row forged for another person in every table', async () => {
    const forged: Record<(typeof TABLES)[number], Record<string, unknown>> = {
      snapshots: { month: '2026-09-01', kind: 'legacy' },
      snapshot_balances: {
        snapshot_id: snapshot,
        account_id: account,
        amount: '1',
        currency: 'USD',
      },
      snapshot_rates: { snapshot_id: snapshot, base: 'RUB', value_in_usd: '0.0125' },
      snapshot_totals: { snapshot_id: snapshot, currency: 'EUR', amount: '1' },
    };
    for (const table of TABLES)
      await expect(
        asUser(b, (tx) => tx`insert into ${tx(table)} ${tx({ user_id: a, ...forged[table] })}`),
        table,
      ).rejects.toThrow(/row-level security/);
  });

  it('keeps one Snapshot per person and month', async () => {
    await expect(insertSnapshot(a, { month: '2026-11-01', kind: 'legacy' })).rejects.toMatchObject({
      code: '23505',
    });
    const other = await insertSnapshot(b, { month: '2026-11-01', kind: 'legacy' });
    expect(other).toBeTruthy();
  });

  it('requires the day of the close on a closed month, and not on a legacy one', async () => {
    const u = await newDbUser('p5');
    await expect(insertSnapshot(u, { month: '2026-01-01', kind: 'closed' })).rejects.toMatchObject({
      code: '23514',
    });
    expect(await insertSnapshot(u, { month: '2026-02-01', kind: 'legacy' })).toBeTruthy();
    expect(
      await insertSnapshot(u, { month: '2026-03-01', kind: 'legacy', taken_on: '2026-04-12' }),
    ).toBeTruthy();
  });

  it('refuses a close dated inside the month it closes', async () => {
    const u = await newDbUser('p5');
    await expect(
      insertSnapshot(u, { month: '2026-01-01', kind: 'closed', taken_on: '2026-01-31' }),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      insertSnapshot(u, { month: '2026-02-01', kind: 'legacy', taken_on: '2026-02-20' }),
    ).rejects.toMatchObject({ code: '23514' });
    expect(
      await insertSnapshot(u, { month: '2026-03-01', kind: 'closed', taken_on: '2026-04-01' }),
    ).toBeTruthy();
  });

  it('refuses a row of one person hung on another person’s Snapshot, even under their own id', async () => {
    const own = { user_id: b };
    await expect(
      sql`insert into snapshot_rates ${sql({ ...own, snapshot_id: snapshot, base: 'RUB', value_in_usd: '1' })}`,
    ).rejects.toMatchObject({ code: '23503' });
    await expect(
      sql`insert into snapshot_totals ${sql({ ...own, snapshot_id: snapshot, currency: 'RUB', amount: '1' })}`,
    ).rejects.toMatchObject({ code: '23503' });
    const theirs = (await new PgAccountRepository(sql).create(b, usd('B'))).id;
    await expect(
      sql`insert into snapshot_balances ${sql({ ...own, snapshot_id: snapshot, account_id: theirs, amount: '1', currency: 'USD' })}`,
    ).rejects.toMatchObject({ code: '23503' });
  });

  it('refuses a frozen balance of another person’s Account, even on the person’s own Snapshot', async () => {
    // Without this, B could pin A's Account to a Snapshot of B's own and leave A
    // unable to delete it: A's delete counts only A's rows, then meets the key.
    const mine = await insertSnapshot(b, {
      month: '2025-01-01',
      kind: 'closed',
      taken_on: '2025-02-10',
    });
    await expect(
      asUser(
        b,
        (tx) =>
          tx`insert into snapshot_balances ${tx({ snapshot_id: mine, user_id: b, account_id: account, amount: '1', currency: 'USD' })}`,
      ),
    ).rejects.toMatchObject({ code: '23503' });
    await sql`delete from snapshots where id = ${mine}`;
  });

  it('goes entirely with the person', async () => {
    const u = await newDbUser('p5');
    const acc = (await new PgAccountRepository(sql).create(u, usd('Main'))).id;
    const s = await insertSnapshot(u, {
      month: '2026-01-01',
      kind: 'closed',
      taken_on: '2026-02-10',
    });
    await sql`insert into snapshot_balances (snapshot_id, user_id, account_id, amount, currency)
      values (${s}, ${u}, ${acc}, '5', 'USD')`;
    await sql`insert into snapshot_rates (snapshot_id, user_id, base, value_in_usd)
      values (${s}, ${u}, 'EUR', '1.1')`;
    await sql`delete from auth.users where id = ${u}`;
    for (const table of TABLES)
      expect(await sql`select 1 from ${sql(table)} where user_id = ${u}`, table).toHaveLength(0);
  });

  it('refuses a month that is not on its first day', async () => {
    const u = await newDbUser('p5');
    await expect(insertSnapshot(u, { month: '2026-01-15', kind: 'legacy' })).rejects.toMatchObject({
      code: '23514',
    });
  });

  it('keeps a plan only on a closed month, and never a negative one', async () => {
    const u = await newDbUser('p5');
    await expect(
      insertSnapshot(u, { month: '2026-01-01', kind: 'legacy', planned_outgo_usd: '10' }),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      insertSnapshot(u, {
        month: '2026-02-01',
        kind: 'closed',
        taken_on: '2026-03-10',
        planned_outgo_usd: '-1',
      }),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('refuses a comment over 500 characters', async () => {
    const u = await newDbUser('p5');
    await expect(
      insertSnapshot(u, { month: '2026-01-01', kind: 'legacy', comment: 'я'.repeat(501) }),
    ).rejects.toMatchObject({ code: '23514' });
    expect(
      await insertSnapshot(u, { month: '2026-02-01', kind: 'legacy', comment: 'я'.repeat(500) }),
    ).toBeTruthy();
  });

  it('keeps a legacy total only in USD, EUR or RUB, and a rate only above zero', async () => {
    const u = await newDbUser('p5');
    const s = await insertSnapshot(u, { month: '2026-01-01', kind: 'legacy' });
    for (const currency of ['USD', 'EUR', 'RUB'])
      await sql`insert into snapshot_totals (snapshot_id, user_id, currency, amount)
        values (${s}, ${u}, ${currency}, '1')`;
    await expect(
      sql`insert into snapshot_totals (snapshot_id, user_id, currency, amount)
        values (${s}, ${u}, 'GBP', '1')`,
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      sql`insert into snapshot_rates (snapshot_id, user_id, base, value_in_usd)
        values (${s}, ${u}, 'EUR', '0')`,
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('stores amounts and rates as exact decimals', async () => {
    const columns = await sql<{ tableName: string; columnName: string; dataType: string }[]>`
      select table_name, column_name, data_type from information_schema.columns
      where table_schema = 'public'
        and (table_name, column_name) in (
          ('snapshots', 'planned_outgo_usd'), ('snapshot_balances', 'amount'),
          ('snapshot_rates', 'value_in_usd'), ('snapshot_totals', 'amount'))`;
    expect(columns).toHaveLength(4);
    expect(columns.every((c) => c.dataType === 'numeric')).toBe(true);
  });

  it('refuses to delete an Account a closed month holds', async () => {
    await expect(sql`delete from accounts where id = ${account}`).rejects.toMatchObject({
      code: '23503',
    });
  });

  it('takes the balances, rates and totals with a deleted Snapshot', async () => {
    const u = await newDbUser('p5');
    const acc = (await new PgAccountRepository(sql).create(u, usd('Gone'))).id;
    const s = await insertSnapshot(u, {
      month: '2026-01-01',
      kind: 'closed',
      taken_on: '2026-02-10',
    });
    await sql`insert into snapshot_balances (snapshot_id, user_id, account_id, amount, currency)
      values (${s}, ${u}, ${acc}, '5', 'USD')`;
    await sql`insert into snapshot_rates (snapshot_id, user_id, base, value_in_usd)
      values (${s}, ${u}, 'EUR', '1.1')`;
    await sql`insert into snapshot_totals (snapshot_id, user_id, currency, amount)
      values (${s}, ${u}, 'USD', '5')`;
    await sql`delete from snapshots where id = ${s}`;
    for (const table of TABLES.slice(1))
      expect(await sql`select 1 from ${sql(table)} where snapshot_id = ${s}`, table).toHaveLength(
        0,
      );
    // With the Snapshot gone, nothing holds the Account any more.
    await sql`delete from accounts where id = ${acc}`;
  });
});
