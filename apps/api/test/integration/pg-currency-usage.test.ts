import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgUserCurrencyRepository } from '../../src/modules/currencies/infrastructure/pg-user-currency-repository.js';
import { newDbUser, sql } from './helpers.js';

const repo = new PgUserCurrencyRepository(sql);
const people: string[] = [];

/** Every kind of record that can hold a currency, as rows of `userId` in EUR. */
async function fill(userId: string) {
  await sql`
    insert into accounts (user_id, name, bank, country, currency, kind, archived_at) values
      (${userId}, 'Everyday', 'B', 'US', 'EUR', 'cash', null),
      (${userId}, 'Spare', 'B', 'US', 'EUR', 'cash', null),
      (${userId}, 'Old', 'B', 'US', 'EUR', 'cash', now()),
      (${userId}, 'Dollars', 'B', 'US', 'USD', 'cash', now())`;
  const [source] = await sql<{ id: string }[]>`
    insert into income_sources (user_id, name, gross_amount, currency, pay_days, active_from)
    values (${userId}, 'Teaching', 100, 'EUR', '{10}', '2026-01-01') returning id`;
  /* An ended source, expense or budget still holds its currency: the months it lived through read it. */
  await sql`
    insert into income_sources (user_id, name, gross_amount, currency, pay_days, active_from, active_to)
    values (${userId}, 'Ended', 100, 'EUR', '{10}', '2025-01-01', '2025-06-30')`;
  await sql`
    insert into inflows (user_id, income_source_id, amount, currency, received_on)
    values (${userId}, ${source!.id}, 100, 'EUR', '2026-02-10')`;
  const [category] = await sql<{ id: string }[]>`
    insert into expense_categories (user_id, name) values (${userId}, 'Rent') returning id`;
  await sql`
    insert into expenses (user_id, category_id, name, amount, currency, period, active_from)
    values (${userId}, ${category!.id}, 'Flat', 100, 'EUR', 'monthly', '2026-01-01')`;
  await sql`
    insert into expenses (user_id, category_id, name, amount, currency, period, active_from, active_to)
    values (${userId}, ${category!.id}, 'Ended', 100, 'EUR', 'monthly', '2025-01-01', '2025-06-30')`;
  await sql`
    insert into budgets (user_id, name, monthly_limit, currency, active_from)
    values (${userId}, 'Food', 100, 'EUR', '2026-01-01')`;
  await sql`
    insert into budgets (user_id, name, monthly_limit, currency, active_from, active_to)
    values (${userId}, 'Ended', 100, 'EUR', '2025-01-01', '2025-06-30')`;
  await sql`
    insert into goals (user_id, name, target_amount, currency, archived_at) values
      (${userId}, 'Boat', 100, 'EUR', null),
      (${userId}, 'Deleted', 100, 'EUR', now())`;
  await sql`
    insert into assets (user_id, name, currency, archived_at) values
      (${userId}, 'Bicycle', 'EUR', null),
      (${userId}, 'Deleted', 'EUR', now())`;
}

describe('where a currency is used', () => {
  let me: string;
  beforeAll(async () => {
    me = await newDbUser('usage');
    const other = await newDbUser('usage-other');
    people.push(me, other);
    await fill(me);
    await fill(other);
  });
  afterAll(async () => {
    await sql`delete from auth.users where id = any(${people})`;
  });

  it('counts this person’s records, the archived accounts apart and nothing deleted', async () => {
    expect(await repo.usage(me, 'EUR')).toEqual({
      accounts: 2,
      archivedAccounts: 1,
      incomeSources: 2,
      inflows: 1,
      expenses: 2,
      budgets: 2,
      goals: 1,
      assets: 1,
    });
  });

  it('finds a currency only an archived account holds', async () => {
    expect(await repo.usage(me, 'USD')).toMatchObject({ accounts: 0, archivedAccounts: 1 });
  });

  it('answers zeros for a currency nothing holds', async () => {
    expect(Object.values(await repo.usage(me, 'COP')).every((n) => n === 0)).toBe(true);
  });
});
