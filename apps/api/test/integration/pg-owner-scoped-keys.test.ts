import { beforeAll, describe, expect, it } from 'vitest';
import { asUser, newDbUser, sql } from './helpers.js';

/**
 * Every foreign key between two tables a person owns reaches its target
 * through (column, user_id) → (id, user_id), the way snapshot_balances does
 * (20261222000027_snapshots.sql). A foreign-key check ignores RLS, so with the
 * id alone a person who learnt the id of someone else's row could hang a row
 * of their own on it.
 */

type Row = Record<string, unknown>;

/** The rows other rows point at, all owned by one person. */
interface Graph {
  account: string;
  other: string;
  goal: string;
  transfer: string;
  source: string;
  inflow: string;
  category: string;
  asset: string;
}
type Target = keyof Graph;

const insert = async (uid: string, table: string, row: Row) => {
  const [r] = await sql<{ id: string }[]>`
    insert into ${sql(table)} ${sql({ user_id: uid, ...row })} returning id`;
  return r!.id;
};

const ACCOUNT = { bank: 'B', country: 'US', currency: 'USD', kind: 'bank_account' };

/** A fresh row of each target kind, pointing at nothing it could be refused over. */
const FRESH: Record<Target, (uid: string, g: Graph) => Promise<string>> = {
  account: (uid) => insert(uid, 'accounts', { name: 'Fresh', ...ACCOUNT }),
  other: (uid) => insert(uid, 'accounts', { name: 'Fresh other', ...ACCOUNT }),
  goal: (uid) => insert(uid, 'goals', { name: 'Goal', target_amount: '100', currency: 'USD' }),
  transfer: (uid, g) =>
    insert(uid, 'transfers', {
      from_account_id: g.account,
      to_account_id: g.other,
      amount_sent: '1',
      amount_received: '1',
      occurred_at: '2026-09-01T00:00:00.000Z',
    }),
  source: (uid) =>
    insert(uid, 'income_sources', {
      name: 'Salary',
      gross_amount: '1000',
      currency: 'USD',
      active_from: '2026-01-01',
    }),
  inflow: (uid, g) =>
    insert(uid, 'inflows', {
      income_source_id: g.source,
      amount: '10',
      currency: 'USD',
      received_on: '2026-09-10',
    }),
  category: (uid) => insert(uid, 'expense_categories', { name: `Cat ${crypto.randomUUID()}` }),
  asset: (uid) => insert(uid, 'assets', { name: 'Flat', currency: 'USD' }),
};

async function graph(uid: string): Promise<Graph> {
  const g = {} as Graph;
  g.account = await FRESH.account(uid, g);
  g.other = await FRESH.other(uid, g);
  g.goal = await FRESH.goal(uid, g);
  g.transfer = await FRESH.transfer(uid, g);
  g.source = await FRESH.source(uid, g);
  g.inflow = await FRESH.inflow(uid, g);
  g.category = await FRESH.category(uid, g);
  g.asset = await FRESH.asset(uid, g);
  return g;
}

interface Key {
  table: string;
  column: string;
  /** The constraint name, kept from before the key became composite. */
  name: string;
  target: Target;
  /** pg_constraint.confdeltype: a = no action, c = cascade, n = set null. */
  onDelete: 'a' | 'c' | 'n';
  /** A row of `table` for the owner of `g` that points at `g[target]` through `column`. */
  row: (g: Graph) => Row;
}

const KEYS: Key[] = [
  {
    table: 'transfers',
    column: 'from_account_id',
    name: 'transfers_from_account_id_fkey',
    target: 'account',
    onDelete: 'a',
    row: (g) => ({
      from_account_id: g.account,
      to_account_id: g.other,
      amount_sent: '1',
      amount_received: '1',
      occurred_at: '2026-09-02T00:00:00.000Z',
    }),
  },
  {
    table: 'transfers',
    column: 'to_account_id',
    name: 'transfers_to_account_id_fkey',
    target: 'account',
    onDelete: 'a',
    row: (g) => ({
      from_account_id: g.other,
      to_account_id: g.account,
      amount_sent: '1',
      amount_received: '1',
      occurred_at: '2026-09-02T00:00:00.000Z',
    }),
  },
  {
    table: 'balance_entries',
    column: 'account_id',
    name: 'balance_entries_account_id_fkey',
    target: 'account',
    onDelete: 'c',
    row: (g) => ({
      account_id: g.account,
      amount: '1',
      recorded_at: '2026-09-03T00:00:00.000Z',
      origin: 'manual',
    }),
  },
  {
    table: 'balance_entries',
    column: 'transfer_id',
    name: 'balance_entries_transfer_id_fkey',
    target: 'transfer',
    onDelete: 'c',
    row: (g) => ({
      account_id: g.account,
      amount: '1',
      recorded_at: '2026-09-03T00:00:00.000Z',
      origin: 'transfer',
      transfer_id: g.transfer,
    }),
  },
  {
    table: 'balance_entries',
    column: 'inflow_id',
    name: 'balance_entries_inflow_id_fkey',
    target: 'inflow',
    onDelete: 'c',
    row: (g) => ({
      account_id: g.account,
      amount: '1',
      recorded_at: '2026-09-03T00:00:00.000Z',
      origin: 'inflow',
      inflow_id: g.inflow,
    }),
  },
  {
    table: 'income_sources',
    column: 'default_account_id',
    name: 'income_sources_default_account_id_fkey',
    target: 'account',
    onDelete: 'n',
    row: (g) => ({
      name: 'Side',
      gross_amount: '1',
      currency: 'USD',
      active_from: '2026-01-01',
      default_account_id: g.account,
    }),
  },
  {
    table: 'inflows',
    column: 'income_source_id',
    name: 'inflows_income_source_id_fkey',
    target: 'source',
    onDelete: 'a',
    row: (g) => ({
      income_source_id: g.source,
      amount: '1',
      currency: 'USD',
      received_on: '2026-09-11',
    }),
  },
  {
    table: 'inflows',
    column: 'account_id',
    name: 'inflows_account_id_fkey',
    target: 'account',
    onDelete: 'a',
    row: (g) => ({
      income_source_id: g.source,
      amount: '1',
      currency: 'USD',
      received_on: '2026-09-11',
      account_id: g.account,
      credited_amount: '1',
    }),
  },
  {
    table: 'expenses',
    column: 'category_id',
    name: 'expenses_category_id_fkey',
    target: 'category',
    onDelete: 'a',
    row: (g) => ({
      category_id: g.category,
      name: 'Rent',
      amount: '1',
      currency: 'USD',
      period: 'monthly',
      active_from: '2026-01-01',
    }),
  },
  {
    table: 'accounts',
    column: 'goal_id',
    name: 'accounts_goal_id_fkey',
    target: 'goal',
    onDelete: 'n',
    row: (g) => ({ name: 'Saved', ...ACCOUNT, goal_id: g.goal }),
  },
  {
    table: 'asset_valuations',
    column: 'asset_id',
    name: 'asset_valuations_asset_id_fkey',
    target: 'asset',
    onDelete: 'c',
    row: (g) => ({ asset_id: g.asset, value: '1', valued_on: '2026-09-01' }),
  },
];

const TARGET_TABLE: Record<Target, string> = {
  account: 'accounts',
  other: 'accounts',
  goal: 'goals',
  transfer: 'transfers',
  source: 'income_sources',
  inflow: 'inflows',
  category: 'expense_categories',
  asset: 'assets',
};

/** A key's name, target, delete rule and columns, in key order. */
const KEY_SHAPE = `
  select conname::text as name, confrelid::regclass::text as target, confdeltype as on_delete,
         array(select a.attname::text from unnest(conkey) with ordinality k(n, o)
               join pg_attribute a on a.attrelid = conrelid and a.attnum = k.n order by k.o) as columns,
         array(select a.attname::text from unnest(confkey) with ordinality k(n, o)
               join pg_attribute a on a.attrelid = confrelid and a.attnum = k.n order by k.o) as target_columns,
         array(select a.attname::text from unnest(confdelsetcols) with ordinality k(n, o)
               join pg_attribute a on a.attrelid = conrelid and a.attnum = k.n order by k.o) as set_null_columns
  from pg_constraint`;

interface Shape {
  name: string;
  target: string;
  onDelete: string;
  columns: string[];
  targetColumns: string[];
  setNullColumns: string[];
}

describe('foreign keys between a person’s tables check the owner', () => {
  it.each(KEYS)('$name reaches its target through ($column, user_id)', async (key) => {
    const [shape] = await sql<Shape[]>`${sql.unsafe(KEY_SHAPE)}
      where conrelid = ${`public.${key.table}`}::regclass and conname = ${key.name}`;
    expect(shape).toEqual({
      name: key.name,
      target: TARGET_TABLE[key.target],
      onDelete: key.onDelete,
      columns: [key.column, 'user_id'],
      targetColumns: ['id', 'user_id'],
      // A key on two columns with a bare `set null` would null user_id too.
      setNullColumns: key.onDelete === 'n' ? [key.column] : [],
    });
  });

  it('leaves no key between two owned tables on the id alone', async () => {
    // Guards the next migration too: any key from a table with user_id to
    // another table with user_id (other than to profiles itself) pairs them.
    const keys = await sql<Shape[]>`${sql.unsafe(KEY_SHAPE)}
      where contype = 'f' and connamespace = 'public'::regnamespace
        and exists (select 1 from pg_attribute where attrelid = conrelid and attname = 'user_id')
        and exists (select 1 from pg_attribute where attrelid = confrelid and attname = 'user_id')`;
    const unpaired = keys.filter((k) => {
      const at = k.columns.indexOf('user_id');
      return at === -1 || k.targetColumns[at] !== 'user_id';
    });
    expect(keys.length).toBeGreaterThanOrEqual(KEYS.length);
    expect(unpaired.map((k) => k.name)).toEqual([]);
  });

  describe('a row pointing at another person’s record', () => {
    let a: Graph;
    let b: Graph;
    let bId: string;

    beforeAll(async () => {
      const aId = await newDbUser('t104');
      bId = await newDbUser('t104');
      a = await graph(aId);
      b = await graph(bId);
    });

    it.each(KEYS)('is refused by $name, on insert and on update', async (key) => {
      // Positive control: the same row pointing at the person's own record goes in.
      const own = await asUser(bId, async (tx) => {
        const [r] = await tx<{ id: string }[]>`
          insert into ${tx(key.table)} ${tx({ user_id: bId, ...key.row(b) })} returning id`;
        return r!.id;
      });
      expect(own).toBeTruthy();

      const foreign = { ...key.row(b), [key.column]: a[key.target] };
      await expect(
        asUser(bId, (tx) => tx`insert into ${tx(key.table)} ${tx({ user_id: bId, ...foreign })}`),
      ).rejects.toMatchObject({ code: '23503', constraint_name: key.name });
      await expect(
        asUser(
          bId,
          (tx) =>
            tx`update ${tx(key.table)} set ${tx({ [key.column]: a[key.target] })} where id = ${own}`,
        ),
      ).rejects.toMatchObject({ code: '23503', constraint_name: key.name });
    });
  });

  describe('deleting the record a row points at', () => {
    it.each(KEYS)('$name keeps its delete rule ($onDelete)', async (key) => {
      const uid = await newDbUser('t104');
      const g = await graph(uid);
      const parent = await FRESH[key.target](uid, g);
      const child = await insert(uid, key.table, key.row({ ...g, [key.target]: parent }));
      const parentTable = TARGET_TABLE[key.target];
      const remove = sql`delete from ${sql(parentTable)} where id = ${parent}`;
      const after = () => sql<Row[]>`select * from ${sql(key.table)} where id = ${child}`;

      if (key.onDelete === 'a') {
        await expect(remove).rejects.toMatchObject({ code: '23503', constraint_name: key.name });
        expect(await after()).toHaveLength(1);
        return;
      }
      await remove;
      const rows = await after();
      if (key.onDelete === 'c') {
        expect(rows).toHaveLength(0);
        return;
      }
      // set null: only the reference goes; the row stays its owner's.
      const camel = key.column.replace(/_(\w)/g, (_, c: string) => c.toUpperCase());
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ [camel]: null, userId: uid });
    });
  });

  it('deleting the person removes every row the keys connect', async () => {
    const uid = await newDbUser('t104');
    const g = await graph(uid);
    for (const key of KEYS) await insert(uid, key.table, key.row(g));

    await sql`delete from auth.users where id = ${uid}`;

    const tables = [...new Set([...KEYS.map((k) => k.table), ...Object.values(TARGET_TABLE)])];
    for (const table of tables) {
      const [row] = await sql<{ n: number }[]>`
        select count(*)::int as n from ${sql(table)} where user_id = ${uid}`;
      expect({ table, rows: row!.n }).toEqual({ table, rows: 0 });
    }
  });
});
