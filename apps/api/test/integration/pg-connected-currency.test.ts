import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import type { Result } from 'neverthrow';
import type { Repos } from '../../src/app.js';
import { createAccount } from '../../src/modules/accounts/application/create-account.js';
import { deleteAccount } from '../../src/modules/accounts/application/delete-account.js';
import { updateAccount } from '../../src/modules/accounts/application/update-account.js';
import {
  createAsset,
  deleteAsset,
  updateAsset,
} from '../../src/modules/assets/application/assets.js';
import {
  createBudget,
  deleteBudget,
  updateBudget,
} from '../../src/modules/budgets/application/budgets.js';
import { connectCurrency } from '../../src/modules/currencies/application/connect.js';
import { disconnectCurrency } from '../../src/modules/currencies/application/disconnect.js';
import { deleteExpense } from '../../src/modules/expenses/application/delete-expense.js';
import {
  createExpense,
  updateExpense,
} from '../../src/modules/expenses/application/save-expense.js';
import { createGoal, deleteGoal, updateGoal } from '../../src/modules/goals/application/goals.js';
import { createIncomeSource } from '../../src/modules/income-sources/application/create-income-source.js';
import { deleteIncomeSource } from '../../src/modules/income-sources/application/delete-income-source.js';
import { updateIncomeSource } from '../../src/modules/income-sources/application/update-income-source.js';
import { createInflow } from '../../src/modules/inflows/application/create-inflow.js';
import { deleteInflow } from '../../src/modules/inflows/application/delete-inflow.js';
import { updateInflow } from '../../src/modules/inflows/application/update-inflow.js';
import type { UnitOfWork } from '../../src/shared/db/unit-of-work.js';
import { once } from '../../src/shared/idempotency/once.js';
import { deps as base, newDbUser, salary, sql, usd } from './helpers.js';

/** A new person has EUR, RUB and USD; everything here is about a fourth currency. */
const CODE = 'GEL';
type Deps = typeof base;
type Answer = Result<unknown, { code: string }>;

const people: string[] = [];
async function person(...extra: string[]): Promise<string> {
  const id = await newDbUser('task-148');
  people.push(id);
  for (const code of extra) await connectCurrency(base.repos.userCurrencies)(id, code);
  return id;
}
afterAll(async () => {
  await sql`delete from auth.users where id = any(${people})`;
});

const listOf = async (userId: string) =>
  (await base.repos.userCurrencies.listConnected(userId)).map((c) => c.code).sort();

interface Kind {
  name: string;
  /** What the record needs before it, made with dollars. */
  before?: (userId: string) => Promise<string>;
  create: (deps: Deps, userId: string, currency: string, parent: string) => Promise<Answer>;
  /** A row put past the use cases: how a record outside the list is there already. */
  insert: (userId: string, currency: string, parent: string) => Promise<string>;
  update: (deps: Deps, userId: string, id: string, patch: object) => Promise<Answer>;
  /** An edit that leaves the currency alone. */
  edit: object;
  remove: (userId: string, id: string) => Promise<Answer>;
}

const idOf = (rows: readonly { id?: string }[]): string => rows[0]!.id!;
const dollarSource = async (userId: string) =>
  idOf(
    await sql<{ id: string }[]>`
      insert into income_sources (user_id, name, gross_amount, currency, active_from)
      values (${userId}, 'Teaching', 100, 'USD', '2026-01-01') returning id`,
  );

const kinds: Kind[] = [
  {
    name: 'accounts',
    create: (d, u, currency) =>
      createAccount(d)(u, {
        ...usd('Purse'),
        currency,
        openingBalance: { amount: '1' },
      } as Parameters<ReturnType<typeof createAccount>>[1]),
    insert: async (u, currency) =>
      idOf(
        await sql`
        insert into accounts (user_id, name, bank, country, currency, kind)
        values (${u}, 'Purse', 'B', 'GE', ${currency}, 'cash') returning id`,
      ),
    update: (d, u, id, patch) => updateAccount(d)(u, id, patch),
    edit: { name: 'Wallet' },
    remove: (u, id) => deleteAccount(base)(u, id),
  },
  {
    name: 'goals',
    create: (d, u, currency) => createGoal(d)(u, { name: 'Boat', targetAmount: '100', currency }),
    insert: async (u, currency) =>
      idOf(
        await sql`
        insert into goals (user_id, name, target_amount, currency)
        values (${u}, 'Boat', 100, ${currency}) returning id`,
      ),
    update: (d, u, id, patch) => updateGoal(d)(u, id, patch),
    edit: { targetAmount: '200' },
    remove: (u, id) => deleteGoal(base)(u, id),
  },
  {
    name: 'assets',
    create: (d, u, currency) =>
      createAsset(d)(u, { name: 'Bicycle', currency, countsInTotal: true }),
    insert: async (u, currency) =>
      idOf(
        await sql`
        insert into assets (user_id, name, currency)
        values (${u}, 'Bicycle', ${currency}) returning id`,
      ),
    update: (d, u, id, patch) => updateAsset(d)(u, id, patch),
    edit: { name: 'Scooter' },
    remove: (u, id) => deleteAsset(base)(u, id),
  },
  {
    name: 'expenses',
    create: (d, u, currency) =>
      createExpense(d)(u, {
        name: 'Flat',
        amount: '100',
        currency,
        period: 'monthly',
        isEssential: false,
        categoryName: 'Home',
      }),
    insert: async (u, currency) => {
      const category = idOf(
        await sql`
        insert into expense_categories (user_id, name) values (${u}, 'Rent') returning id`,
      );
      return idOf(
        await sql`
        insert into expenses (user_id, category_id, name, amount, currency, period, active_from)
        values (${u}, ${category}, 'Flat', 100, ${currency}, 'monthly', '2026-01-01') returning id`,
      );
    },
    update: (d, u, id, patch) => updateExpense(d)(u, id, patch),
    edit: { amount: '120' },
    remove: (u, id) => deleteExpense(base.repos)(u, id),
  },
  {
    name: 'budgets',
    create: (d, u, currency) => createBudget(d)(u, { name: 'Food', monthlyLimit: '100', currency }),
    insert: async (u, currency) =>
      idOf(
        await sql`
        insert into budgets (user_id, name, monthly_limit, currency, active_from)
        values (${u}, 'Food', 100, ${currency}, '2026-01-01') returning id`,
      ),
    update: (d, u, id, patch) => updateBudget(d)(u, id, patch),
    edit: { monthlyLimit: '120' },
    remove: (u, id) => deleteBudget(base)(u, id),
  },
  {
    name: 'income sources',
    create: (d, u, currency) => createIncomeSource(d)(u, { ...salary, name: 'Lessons', currency }),
    insert: async (u, currency) =>
      idOf(
        await sql`
        insert into income_sources (user_id, name, gross_amount, currency, active_from)
        values (${u}, 'Lessons', 100, ${currency}, '2026-01-01') returning id`,
      ),
    update: (d, u, id, patch) => updateIncomeSource(d)(u, id, patch),
    edit: { grossAmount: '120' },
    remove: (u, id) => deleteIncomeSource(base)(u, id),
  },
  {
    name: 'inflows',
    before: dollarSource,
    create: (d, u, currency, incomeSourceId) =>
      createInflow(d)(u, { incomeSourceId, amount: '100', currency }),
    insert: async (u, currency, source) =>
      idOf(
        await sql`
        insert into inflows (user_id, income_source_id, amount, currency, received_on)
        values (${u}, ${source}, 100, ${currency}, '2026-02-10') returning id`,
      ),
    update: (d, u, id, patch) => updateInflow(d)(u, id, patch),
    edit: { amount: '120' },
    remove: (u, id) => deleteInflow(base)(u, id),
  },
];

const parentOf = async (kind: Kind, userId: string) => (await kind.before?.(userId)) ?? '';
const held = async (userId: string) => {
  const usage = await base.repos.userCurrencies.usage(userId, CODE);
  return Object.values(usage).reduce((sum, n) => sum + n, 0);
};
const codeOf = (answer: Answer) => (answer.isErr() ? answer.error.code : 'ok');

describe.each(kinds)('a currency that is not on the list: $name', (kind) => {
  it('is refused for a new record, and nothing is written', async () => {
    const me = await person();
    const parent = await parentOf(kind, me);
    expect(codeOf(await kind.create(base, me, CODE, parent))).toBe('CURRENCY_NOT_CONNECTED');
    expect(await held(me)).toBe(0);
    const [left] = await sql`
      select count(*)::int as n from expense_categories where user_id = ${me}`;
    expect(left!.n).toBe(0);
    await connectCurrency(base.repos.userCurrencies)(me, CODE);
    expect(codeOf(await kind.create(base, me, CODE, parent))).toBe('ok');
  });

  it('is refused for a record that is in another currency', async () => {
    const me = await person();
    const id = await kind.insert(me, 'USD', await parentOf(kind, me));
    expect(codeOf(await kind.update(base, me, id, { currency: CODE }))).toBe(
      'CURRENCY_NOT_CONNECTED',
    );
    expect(await held(me)).toBe(0);
    expect(codeOf(await kind.update(base, me, id, { currency: 'EUR' }))).toBe('ok');
  });

  it('does not get in the way of a record that is already in it', async () => {
    const me = await person();
    const id = await kind.insert(me, CODE, await parentOf(kind, me));
    expect(codeOf(await kind.update(base, me, id, kind.edit))).toBe('ok');
    // A form that sends every field says the same currency again: that is no change.
    expect(codeOf(await kind.update(base, me, id, { ...kind.edit, currency: CODE }))).toBe('ok');
    expect(await held(me)).toBe(1);
    expect(codeOf(await kind.remove(me, id))).toBe('ok');
    expect(await held(me)).toBe(0);
  });
});

/** A door the test opens; `reached` settles once the transaction stands at it. */
function gate() {
  let open = () => {};
  let arrive = () => {};
  const opened = new Promise<void>((resolve) => (open = resolve));
  const reached = new Promise<void>((resolve) => (arrive = resolve));
  return { open, opened, arrive, reached };
}

/** The unit of work does everything, then stands at the door before it commits. */
const heldOpen = (door: ReturnType<typeof gate>): UnitOfWork<Repos> =>
  ((fn) =>
    base.uow(async (repos) => {
      const done = await fn(repos);
      door.arrive();
      await door.opened;
      return done;
    })) as UnitOfWork<Repos>;

const settledWithin = (p: Promise<unknown>, ms: number) =>
  Promise.race([
    p.then(() => true),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), ms)),
  ]);

const remove = (uow: UnitOfWork<Repos>, userId: string): Promise<Answer> =>
  disconnectCurrency(uow)(userId, CODE);

describe.each(kinds)('a currency leaves the list while a record enters it: $name', (kind) => {
  const enter: { how: string; prepare: (me: string) => Promise<(d: Deps) => Promise<Answer>> }[] = [
    {
      how: 'a new record',
      prepare: async (me) => {
        const parent = await parentOf(kind, me);
        return (d) => kind.create(d, me, CODE, parent);
      },
    },
    {
      how: 'a change of currency',
      prepare: async (me) => {
        const id = await kind.insert(me, 'USD', await parentOf(kind, me));
        return (d) => kind.update(d, me, id, { currency: CODE });
      },
    },
  ];

  it.each(enter)('$how waits for the removal under way and is refused', async ({ prepare }) => {
    const me = await person(CODE);
    const write = await prepare(me);
    const door = gate();
    const removal = remove(heldOpen(door), me);
    await door.reached;
    const writing = write(base);
    const early = await settledWithin(writing, 150);
    door.open();
    expect(codeOf(await removal)).toBe('ok');
    expect(codeOf(await writing)).toBe('CURRENCY_NOT_CONNECTED');
    expect(early).toBe(false);
    expect(await held(me)).toBe(0);
  });

  it.each(enter)('the removal waits for $how under way and is refused', async ({ prepare }) => {
    const me = await person(CODE);
    const write = await prepare(me);
    const door = gate();
    const writing = write({ ...base, uow: heldOpen(door) });
    // A write with no transaction of its own never comes to the door.
    expect(await settledWithin(door.reached, 2_000)).toBe(true);
    const removal = remove(base.uow, me);
    const early = await settledWithin(removal, 150);
    door.open();
    expect(codeOf(await writing)).toBe('ok');
    expect(codeOf(await removal)).toBe('CURRENCY_IN_USE');
    expect(early).toBe(false);
    expect(await listOf(me)).toContain(CODE);
  });

  it('never lets both through when nothing holds either of them', async () => {
    const me = await person(CODE);
    const parent = await parentOf(kind, me);
    for (let round = 0; round < 12; round += 1) {
      await connectCurrency(base.repos.userCurrencies)(me, CODE);
      // Every other time the create runs under a key, as the app sends it.
      const create = () =>
        round % 2 === 0
          ? kind.create(base, me, CODE, parent)
          : once(base, { userId: me, key: randomUUID(), fingerprint: String(round) }, 201, (tx) =>
              kind.create({ ...base, ...tx }, me, CODE, parent),
            ).then((o) => (o as { result: Answer }).result);
      const both =
        round % 4 < 2
          ? await Promise.all([create(), remove(base.uow, me)])
          : (await Promise.all([remove(base.uow, me), create()])).reverse();
      expect(both.map(codeOf)).toSatisfy(
        (codes: string[]) =>
          codes.join() === 'ok,CURRENCY_IN_USE' || codes.join() === 'CURRENCY_NOT_CONNECTED,ok',
      );
      const onList = (await listOf(me)).includes(CODE);
      expect((await held(me)) > 0).toBe(onList);
      // Clear the table for the next round.
      await sql`delete from inflows where user_id = ${me} and currency = ${CODE}`;
      for (const table of ['accounts', 'goals', 'assets', 'expenses', 'budgets', 'income_sources'])
        await sql`delete from ${sql(table)} where user_id = ${me} and currency = ${CODE}`;
    }
  });
});

describe('the list itself', () => {
  it('keeps one currency when the last two are removed at once', async () => {
    for (let round = 0; round < 10; round += 1) {
      const me = await person();
      expect((await disconnectCurrency(base.uow)(me, 'RUB')).isOk()).toBe(true);
      const answers = await Promise.all(
        ['EUR', 'USD'].map((code) => disconnectCurrency(base.uow)(me, code)),
      );
      expect(answers.map(codeOf).sort()).toEqual(['LAST_CURRENCY', 'ok']);
      expect(await listOf(me)).toHaveLength(1);
    }
  });

  it('is not held by a goal that waits for its account', async () => {
    // Held, it would close a ring: the removal waits for the goal, the goal for the account, and
    // whoever has the account and is changing its currency for the removal.
    const me = await person(CODE);
    const [account] = await sql<{ id: string }[]>`
      insert into accounts (user_id, name, bank, country, currency, kind)
      values (${me}, 'Purse', 'B', 'GE', 'USD', 'cash') returning id`;
    const door = gate();
    const edit = heldOpen(door)((repos) => repos.accounts.lock(me, [account!.id]));
    await door.reached;
    const goal = createGoal(base)(me, {
      name: 'Boat',
      targetAmount: '100',
      currency: 'USD',
      accountIds: [account!.id],
    });
    const early = await settledWithin(goal, 150);
    const removal = remove(base.uow, me);
    const passed = await settledWithin(removal, 2_000);
    door.open();
    await edit;
    expect(codeOf(await goal)).toBe('ok');
    expect(codeOf(await removal)).toBe('ok');
    expect({ early, passed }).toEqual({ early: false, passed: true });
  });

  it('is asked again when a deleted goal or asset comes back', async () => {
    const me = await person();
    for (const kind of kinds.filter((k) => k.name === 'goals' || k.name === 'assets')) {
      const id = await kind.insert(me, CODE, '');
      // Nothing comes back here: it was never deleted.
      expect(codeOf(await kind.update(base, me, id, { archivedAt: null }))).toBe('ok');
      await sql`update ${sql(kind.name)} set archived_at = now() where id = ${id}`;
      expect(codeOf(await kind.update(base, me, id, { archivedAt: null }))).toBe(
        'CURRENCY_NOT_CONNECTED',
      );
      expect(await held(me)).toBe(0);
      expect(codeOf(await kind.update(base, me, id, kind.edit))).toBe('ok');
      expect(codeOf(await kind.update(base, me, id, { archivedAt: null, currency: 'USD' }))).toBe(
        'ok',
      );
    }
  });

  it('is asked for an inflow that takes the currency of its source', async () => {
    const me = await person();
    const [source] = await sql<{ id: string }[]>`
      insert into income_sources (user_id, name, gross_amount, currency, active_from)
      values (${me}, 'Lessons', 100, ${CODE}, '2026-01-01') returning id`;
    const answer = await createInflow(base)(me, { incomeSourceId: source!.id, amount: '100' });
    expect(codeOf(answer)).toBe('CURRENCY_NOT_CONNECTED');
  });
});
