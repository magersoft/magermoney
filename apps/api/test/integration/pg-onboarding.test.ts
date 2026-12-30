import { afterEach, describe, expect, it } from 'vitest';
import { FixedClock } from '@magermoney/domain';
import { onboarding } from '../../src/modules/profiles/application/onboarding.js';
import { deps, newDbUser, salary, sql, usd } from './helpers.js';

const people: string[] = [];
async function person() {
  const id = await newDbUser('task107');
  people.push(id);
  return id;
}
afterEach(async () => {
  if (people.length) await sql`delete from auth.users where id in ${sql(people.splice(0))}`;
});

const first = '2026-12-27T09:00:00.000Z';
const later = '2026-12-28T09:00:00.000Z';
const at = (instant: string) => onboarding({ ...deps, clock: new FixedClock(new Date(instant)) });
const offer = { state: 'offer', onboardingCompletedAt: null };
const done = (onboardingCompletedAt: string) => ({ state: 'done', onboardingCompletedAt });
const stored = async (id: string) =>
  (await deps.repos.profiles.findById(id))?.onboardingCompletedAt;

const account = (id: string) => deps.repos.accounts.create(id, usd('Cash'));
const source = (id: string) =>
  deps.repos.incomeSources.insert(id, {
    ...salary,
    activeTo: '2026-02-01',
    defaultAccountId: null,
  });
const category = async (id: string) => {
  const [row] = await sql<{ id: string }[]>`
    insert into expense_categories (user_id, name) values (${id}, 'Home') returning id`;
  return row!.id;
};
const manualRate = (id: string) => sql`
  insert into rates (user_id, base, value, date, source) values (${id}, 'EUR', '1', '2026-01-01', 'manual')`;

// Children need their own parent's row under the owner-scoped foreign keys.
const evidence: [string, (id: string) => Promise<unknown>][] = [
  ['Account', account],
  [
    'legacy income alone',
    (id) => sql`insert into legacy_income (user_id, month, usd, eur, rub, usd_rub, eur_usd)
      values (${id}, '2020-03-01', 1.25, 1, 100, 80, 1.25)`,
  ],
  [
    'archived Account',
    async (id) => {
      const row = await account(id);
      return deps.repos.accounts.setArchived(id, row.id, first);
    },
  ],
  [
    'Balance entry',
    (id) => deps.repos.accounts.create(id, usd('Bank'), { amount: '1', recordedAt: first }),
  ],
  [
    'Transfer',
    async (id) => {
      const from = await account(id);
      const to = await deps.repos.accounts.create(id, usd('Bank'));
      return sql`insert into transfers (user_id, from_account_id, to_account_id, amount_sent, amount_received, occurred_at)
      values (${id}, ${from.id}, ${to.id}, '1', '1', now())`;
    },
  ],
  ['ended Income source', source],
  [
    'Inflow',
    async (id) => sql`
    insert into inflows (user_id, income_source_id, amount, currency, received_on)
    values (${id}, ${(await source(id)).id}, '1', 'USD', '2026-01-10')`,
  ],
  ['custom Expense category', category],
  [
    'Expense',
    async (id) => sql`
    insert into expenses (user_id, category_id, name, amount, currency, period, active_from)
    values (${id}, ${await category(id)}, 'Rent', '1', 'USD', 'monthly', '2026-01-01')`,
  ],
  [
    'Budget',
    (id) => sql`insert into budgets (user_id, name, monthly_limit, currency, active_from)
    values (${id}, 'Food', '1', 'USD', '2026-01-01')`,
  ],
  [
    'Goal',
    (id) => sql`insert into goals (user_id, name, target_amount, currency)
    values (${id}, 'Trip', '1', 'USD')`,
  ],
  ['Asset', (id) => sql`insert into assets (user_id, name, currency) values (${id}, 'Car', 'USD')`],
  ['manual Rate alone', manualRate],
  [
    'legacy Snapshot alone',
    (id) => sql`insert into snapshots (user_id, month, kind)
    values (${id}, '2026-01-01', 'legacy')`,
  ],
  [
    'closed Snapshot',
    (id) => sql`insert into snapshots (user_id, month, kind, taken_on)
    values (${id}, '2026-01-01', 'closed', '2026-02-01')`,
  ],
];

describe('onboarding in Postgres', () => {
  it('offers with trigger defaults, connected currencies and shared Rates', async () => {
    const id = await person();
    const connected = await deps.repos.userCurrencies.listConnected(id);
    expect(connected.map((c) => c.code).sort()).toEqual(['EUR', 'RUB', 'USD']);
    const [rate] = await sql<{ id: string }[]>`insert into rates (base, value, date, source)
      values ('EUR', '1', '1999-01-01', 'api') on conflict do nothing returning id`;
    try {
      expect((await at(first)(id, { action: 'check' }))._unsafeUnwrap()).toEqual(offer);
      expect(await stored(id)).toBeNull();
    } finally {
      if (rate) await sql`delete from rates where id = ${rate.id}`;
    }
  });

  it.each(evidence)('counts %s only for its owner', async (_, seed) => {
    const owner = await person();
    const other = await person();
    await seed(owner);
    expect((await at(first)(other, { action: 'check' }))._unsafeUnwrap()).toEqual(offer);
    expect(await stored(other)).toBeNull();
    expect((await at(first)(owner, { action: 'check' }))._unsafeUnwrap()).toEqual(done(first));
    expect(await stored(owner)).toBe(first);
  });

  it('remembers a Rates-only import after the last row is removed', async () => {
    const id = await person();
    await manualRate(id);
    expect((await at(first)(id, { action: 'check' }))._unsafeUnwrap()).toEqual(done(first));
    await sql`delete from rates where user_id = ${id}`;
    expect((await at(later)(id, { action: 'check' }))._unsafeUnwrap()).toEqual(done(first));
    expect(await stored(id)).toBe(first);
  });

  it('keeps the first finish after a lost response and retry', async () => {
    const id = await person();
    await at(first)(id, { action: 'finish' });
    expect(await stored(id)).toBe(first);
    expect((await at(later)(id, { action: 'finish' }))._unsafeUnwrap()).toEqual(done(first));
    expect(await stored(id)).toBe(first);
  });

  it('holds the profile lock until the check commits, even for an offer', async () => {
    const id = await person();
    await deps.uow(async (repos) => {
      const check = onboarding({ ...deps, uow: (fn) => fn(repos) });
      expect((await check(id, { action: 'check' }))._unsafeUnwrap()).toEqual(offer);
      await expect(
        sql`select id from profiles where id = ${id} for update nowait`,
      ).rejects.toMatchObject({ code: '55P03' });
    });
  });

  it('serialises two tabs that can both stamp the same profile', async () => {
    const id = await person();
    await manualRate(id);
    const [check, finish] = await Promise.all([
      at(first)(id, { action: 'check' }),
      at(later)(id, { action: 'finish' }),
    ]);
    const stamp = await stored(id);
    expect([first, later]).toContain(stamp);
    expect(check._unsafeUnwrap()).toEqual(done(stamp!));
    expect(finish._unsafeUnwrap()).toEqual(done(stamp!));
  });
});
