import { describe, expect, it } from 'vitest';
import type { AssetDto, IncomeSourceDto } from '@magermoney/contracts';
import { deleteAccount } from '../../src/modules/accounts/application/delete-account.js';
import { deleteAsset, updateAsset } from '../../src/modules/assets/application/assets.js';
import {
  addValuation,
  deleteValuation,
  updateValuation,
} from '../../src/modules/assets/application/valuations.js';
import { deleteIncomeSource } from '../../src/modules/income-sources/application/delete-income-source.js';
import { pgRepos } from '../../src/shared/db/pg-unit-of-work.js';
import type { Repos } from '../../src/app.js';
import {
  atOnce,
  failures,
  made,
  newAccount,
  newPerson,
  send,
  shuffled,
  times,
  whileOpen,
  type Answer,
  type Call,
} from './at-once.js';
import { deps } from './helpers.js';

/**
 * A record that points at another one, written while that other one is being deleted on
 * another device (TASK-175). What it points at is held before it is looked at: a look
 * alone finds a row that is gone by the time of the write, and the foreign key answers 500.
 */
const inside = (repos: Repos): typeof deps => ({ ...deps, repos, uow: (fn) => fn(repos) });

/** `first` is done on one device and not over yet when `call` comes from another. */
async function during(
  uid: string,
  first: (d: typeof deps) => Promise<{ isErr(): boolean }>,
  call: Call,
): Promise<Answer> {
  const answer = await whileOpen(async (tx, meet) => {
    if ((await first(inside(pgRepos(tx)))).isErr()) throw new Error('the first write is refused');
    const sent = send(uid, call);
    await meet(sent);
    return { sent };
  });
  return answer.sent;
}

async function person() {
  const uid = await newPerson('t175');
  const account = await newAccount(uid, 'Alpha');
  const source = await made(uid, 'POST', '/income-sources', {
    name: 'Work',
    grossAmount: '100',
    currency: 'USD',
    defaultAccountId: account.id,
    isPrimary: true,
  });
  const spare = await made(uid, 'POST', '/income-sources', {
    name: 'Spare',
    grossAmount: '100',
    currency: 'USD',
  });
  const asset = await made<AssetDto>(uid, 'POST', '/assets', { name: 'Garage', currency: 'USD' });
  const valuation = await made(uid, 'POST', `/assets/${asset.id}/valuations`, {
    value: '200',
    valuedOn: '2026-01-01',
  });
  const [seen] = await made<AssetDto[]>(uid, 'GET', '/assets');
  return {
    uid,
    account: account.id,
    source: source.id,
    spare: spare.id,
    asset: asset.id,
    valuation: valuation.id,
    /** The version of the asset at 200. */
    seen: seen!.versionWithAmount,
  };
}
type Person = Awaited<ReturnType<typeof person>>;
const sourcesOf = (uid: string) => made<IncomeSourceDto[]>(uid, 'GET', '/income-sources');

describe('an account that is being deleted', () => {
  const gone = (p: Person) => (d: typeof deps) => deleteAccount(d)(p.uid, p.account);

  it.each<[string, (p: Person) => Call]>([
    [
      'a new source',
      (p) => ({
        what: 'new',
        method: 'POST',
        path: '/income-sources',
        body: { name: 'New', grossAmount: '1', currency: 'USD', defaultAccountId: p.account },
      }),
    ],
    [
      'a source',
      (p) => ({
        what: 'edit',
        method: 'PATCH',
        path: `/income-sources/${p.spare}`,
        body: { defaultAccountId: p.account },
      }),
    ],
    [
      'the primary source',
      (p) => ({
        what: 'edit',
        method: 'PATCH',
        path: `/income-sources/${p.spare}`,
        body: { defaultAccountId: p.account, isPrimary: true },
      }),
    ],
  ])('is not the account of %s: it is told so', async (_, call) => {
    const p = await person();
    const answer = await during(p.uid, gone(p), call(p));
    expect([answer.status, answer.json]).toMatchObject([
      400,
      { code: 'default_account_not_found' },
    ]);
    expect((await sourcesOf(p.uid)).map((s) => s.defaultAccountId)).toEqual([null, null]);
  });

  it('leaves its source, which is renamed meanwhile, without an account', async () => {
    const p = await person();
    const answer = await during(p.uid, gone(p), {
      what: 'rename',
      method: 'PATCH',
      path: `/income-sources/${p.source}`,
      body: { name: 'Renamed' },
    });
    expect([answer.status, answer.json]).toMatchObject([
      200,
      { name: 'Renamed', defaultAccountId: null },
    ]);
  });

  it('and a source that takes the first place do not wait for each other', async () => {
    const p = await person();
    const { sent } = await whileOpen(async (tx, meet) => {
      const d = inside(pgRepos(tx));
      await d.repos.accounts.lock(p.uid, [p.account]);
      const sent = send(p.uid, {
        what: 'primary',
        method: 'PATCH',
        path: `/income-sources/${p.spare}`,
        body: { defaultAccountId: p.account, isPrimary: true },
      });
      await meet(sent);
      expect((await deleteAccount(d)(p.uid, p.account)).isOk()).toBe(true);
      return { sent };
    });
    expect((await sent).status).toBe(400);
  });
});

describe('a source that is being deleted', () => {
  const gone = (p: Person) => (d: typeof deps) => deleteIncomeSource(d)(p.uid, p.spare);

  it('takes no new inflow', async () => {
    const p = await person();
    const answer = await during(p.uid, gone(p), {
      what: 'inflow',
      method: 'POST',
      path: '/inflows',
      body: { incomeSourceId: p.spare, amount: '5', accountId: p.account },
    });
    expect(answer.status).toBe(404);
    expect((await made<{ balance: string }[]>(p.uid, 'GET', '/accounts'))[0]!.balance).toBe('1000');
  });

  it('takes no inflow of another source', async () => {
    const p = await person();
    const inflow = await made(p.uid, 'POST', '/inflows', { incomeSourceId: p.source, amount: '5' });
    const answer = await during(p.uid, gone(p), {
      what: 'inflow',
      method: 'PATCH',
      path: `/inflows/${inflow.id}`,
      body: { incomeSourceId: p.spare },
    });
    expect(answer.status).toBe(404);
  });
});

describe('a category that is being deleted', () => {
  const expense = { name: 'Rent', amount: '5', currency: 'USD', period: 'monthly' };
  const category = (uid: string) => made(uid, 'POST', '/expense-categories', { name: 'Home' });
  const gone = (uid: string, id: string) => async (d: typeof deps) => {
    const outcome = await d.repos.expenseCategories.delete(uid, id);
    return { isErr: () => outcome !== 'deleted' };
  };

  it('takes no expense by its id', async () => {
    const uid = await newPerson('t175');
    const other = await made(uid, 'POST', '/expenses', { ...expense, categoryName: 'Other' });
    for (const call of [
      { method: 'POST' as const, path: '/expenses', body: expense },
      { method: 'PATCH' as const, path: `/expenses/${other.id}`, body: {} },
    ]) {
      const { id } = await category(uid);
      const answer = await during(uid, gone(uid, id), {
        ...call,
        what: 'expense',
        body: { ...call.body, categoryId: id },
      });
      expect(answer.status).toBe(404);
    }
  });

  it('is made again for an expense that names it', async () => {
    const uid = await newPerson('t175');
    const { id } = await category(uid);
    const answer = await during(uid, gone(uid, id), {
      what: 'expense',
      method: 'POST',
      path: '/expenses',
      body: { ...expense, categoryName: 'home' },
    });
    expect(answer.status).toBe(201);
    const categories = await made<{ id: string; name: string }[]>(
      uid,
      'GET',
      '/expense-categories',
    );
    expect(categories.map((c) => c.name)).toEqual(['home']);
    expect(categories[0]!.id).not.toBe(id);
  });
});

describe('an asset', () => {
  const deletions = (p: Person): Call[] => [
    { what: 'deleted', method: 'DELETE', path: `/assets/${p.asset}`, version: p.seen },
    {
      what: 'archived',
      method: 'PATCH',
      path: `/assets/${p.asset}`,
      body: { archivedAt: '2026-12-01T00:00:00.000Z' },
      version: p.seen,
    },
  ];

  /** The worth is written on one device while the other deletes the asset over the 200 it shows. */
  it.each<
    [string, string | null, (p: Person) => (d: typeof deps) => Promise<{ isErr(): boolean }>]
  >([
    [
      'a new worth',
      '777',
      (p) => (d) => addValuation(d)(p.uid, p.asset, { value: '777', valuedOn: '2026-02-01' }),
    ],
    [
      'a changed worth',
      '777',
      (p) => (d) => updateValuation(d)(p.uid, p.valuation, { value: '777' }),
    ],
    ['a deleted worth', null, (p) => (d) => deleteValuation(d)(p.uid, p.valuation)],
  ])('is not deleted by an answer about 200: %s', async (_, value, write) => {
    for (const i of [0, 1]) {
      const p = await person();
      const answer = await during(p.uid, write(p), deletions(p)[i]!);
      expect([answer.status, answer.json]).toMatchObject([
        409,
        { code: 'record_changed', current: { value, archivedAt: null } },
      ]);
      const [asset] = await made<AssetDto[]>(p.uid, 'GET', '/assets');
      expect(asset).toMatchObject({ value, archivedAt: null });
    }
  });

  it.each<[string, (p: Person) => (d: typeof deps) => Promise<{ isErr(): boolean }>]>([
    ['deleted', (p) => (d) => deleteAsset(d)(p.uid, p.asset)],
    [
      'archived',
      (p) => (d) => updateAsset(d)(p.uid, p.asset, { archivedAt: '2026-12-01T00:00:00.000Z' }),
    ],
  ])('takes no worth while it is being %s, or after', async (_, gone) => {
    const p = await person();
    const worth: Call = {
      what: 'worth',
      method: 'POST',
      path: `/assets/${p.asset}/valuations`,
      body: { value: '777', valuedOn: '2026-02-01' },
    };
    expect((await during(p.uid, gone(p), worth)).status).toBe(404);
    expect((await send(p.uid, worth)).status).toBe(404);
    const change: Call = {
      what: 'worth',
      method: 'PATCH',
      path: `/valuations/${p.valuation}`,
      body: { value: '777' },
    };
    expect((await send(p.uid, change)).status).toBe(404);
  });
});

it('a worth that is being deleted is not there to be changed, and is no second one for its day', async () => {
  const p = await person();
  const answer = await during(p.uid, (d) => deleteValuation(d)(p.uid, p.valuation), {
    what: 'worth',
    method: 'PATCH',
    path: `/valuations/${p.valuation}`,
    body: { value: '777' },
  });
  expect(answer.status).toBe(404);
});

describe('a goal that is being deleted', () => {
  /** A goal with nothing saved on it, as the person who deletes it has it in front of them. */
  const goalFor = async (uid: string) => {
    const goal = await made(uid, 'POST', '/goals', {
      name: 'Trip',
      targetAmount: '1',
      currency: 'USD',
    });
    const deletion: Call = {
      what: 'delete',
      method: 'PATCH',
      path: `/goals/${goal.id}`,
      body: { archivedAt: '2026-12-01T00:00:00.000Z', releases: [] },
      version: goal.version,
    };
    return { id: goal.id, deletion };
  };

  it('stays when an account is put to it at that moment', async () => {
    const p = await person();
    const goal = await goalFor(p.uid);
    const link = async (d: typeof deps) => {
      const linked = await d.repos.accounts.setGoal(p.uid, p.account, goal.id);
      return { isErr: () => linked === null };
    };
    const answer = await during(p.uid, link, goal.deletion);
    expect([answer.status, answer.json]).toMatchObject([
      409,
      { code: 'record_changed', current: { id: goal.id, archivedAt: null } },
    ]);
    const accounts = await made<{ goalId: string | null }[]>(p.uid, 'GET', '/accounts');
    expect(accounts.map((a) => a.goalId)).toEqual([goal.id]);
  });
});

it.each([1, 2, 3])(
  'accounts are deleted, sources changed and money moved at once without a 500, series %i',
  async () => {
    const uid = await newPerson('t175');
    const kept: string[] = [];
    for (const i of times(4, (i) => i)) kept.push((await newAccount(uid, `Kept ${i}`)).id);
    const doomed: string[] = [];
    for (const i of times(24, (i) => i)) doomed.push((await newAccount(uid, `Gone ${i}`)).id);
    const sources: string[] = [];
    for (const i of times(4, (i) => i))
      sources.push(
        (
          await made(uid, 'POST', '/income-sources', {
            name: `Source ${i}`,
            grossAmount: '1',
            currency: 'USD',
            isPrimary: i === 0,
            defaultAccountId: doomed[i],
          })
        ).id,
      );
    const goals: string[] = [];
    for (const i of times(12, (i) => i))
      goals.push(
        (await made(uid, 'POST', '/goals', { name: `G${i}`, targetAmount: '1', currency: 'USD' }))
          .id,
      );
    const answers = await atOnce(uid, [
      ...doomed.map((id): Call => ({ what: 'account', method: 'DELETE', path: `/accounts/${id}` })),
      ...times(48, (i): Call => ({
        what: 'source',
        method: 'PATCH',
        path: `/income-sources/${sources[i % 4]}`,
        body: { defaultAccountId: doomed[i % 24], ...(i % 2 ? { isPrimary: true } : {}) },
      })),
      ...times(24, (i): Call => ({
        what: 'new source',
        method: 'POST',
        path: '/income-sources',
        body: {
          name: `N${i}`,
          grossAmount: '1',
          currency: 'USD',
          isPrimary: i % 3 === 0,
          defaultAccountId: doomed[i],
        },
      })),
      ...times(24, (i): Call => ({
        what: 'transfer',
        method: 'POST',
        path: '/transfers',
        body: { fromAccountId: kept[i % 4], toAccountId: kept[(i + 1) % 4], amountSent: '1' },
      })),
      ...times(12, (): Call => ({
        what: 'order',
        method: 'PATCH',
        path: '/accounts/order',
        body: { ids: shuffled(kept) },
      })),
      ...goals.map((id): Call => ({ what: 'goal', method: 'DELETE', path: `/goals/${id}` })),
    ]);
    expect(failures(answers)).toEqual([]);
    const of = (what: string) =>
      new Set(answers.filter((a) => a.what === what).map((a) => a.status));
    expect(of('account')).toEqual(new Set([204]));
    expect(of('goal')).toEqual(new Set([204]));
    expect(of('order')).toEqual(new Set([204]));
    /* Every account asked for is gone in the end, and no source remembers one. */
    const left = await sourcesOf(uid);
    expect(left.filter((s) => s.defaultAccountId !== null)).toEqual([]);
    expect(left.filter((s) => s.isPrimary)).toHaveLength(1);
  },
  60_000,
);
