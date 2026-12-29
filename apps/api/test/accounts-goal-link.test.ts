import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { testDeps } from './helpers/deps.js';
import { authed, SECRET } from './helpers/http.js';

const mk = () => createApp(testDeps({ jwtSecret: SECRET }));
const car = { name: 'Car', targetAmount: '10000', currency: 'EUR' };
const savings = {
  name: 'Savings',
  bank: 'N26',
  country: 'DE',
  currency: 'EUR',
  kind: 'bank_account',
};

const setup = async () => {
  const app = mk();
  const goal = await (await authed(app, 'POST', '/goals', car)).json();
  const account = await (await authed(app, 'POST', '/accounts', savings)).json();
  return { app, goal, account };
};

describe('a goal made together with its accounts', () => {
  const goals = async (app: ReturnType<typeof mk>) => (await authed(app, 'GET', '/goals')).json();
  const goalOf = async (app: ReturnType<typeof mk>, id: string) =>
    (await (await authed(app, 'GET', '/accounts')).json()).find((a: { id: string }) => a.id === id)
      .goalId;

  it('holds them from the start', async () => {
    const app = mk();
    const a = await (await authed(app, 'POST', '/accounts', savings)).json();
    const b = await (await authed(app, 'POST', '/accounts', savings)).json();
    const res = await authed(app, 'POST', '/goals', { ...car, accountIds: [a.id, b.id, a.id] });
    expect(res.status).toBe(201);
    const goal = await res.json();
    expect(await goalOf(app, a.id)).toBe(goal.id);
    expect(await goalOf(app, b.id)).toBe(goal.id);
  });

  it('is reached at once when the accounts already hold enough', async () => {
    const app = mk();
    const a = await (
      await authed(app, 'POST', '/accounts', { ...savings, openingBalance: { amount: '10000' } })
    ).json();
    const goal = await (await authed(app, 'POST', '/goals', { ...car, accountIds: [a.id] })).json();
    expect(goal.achievedAt).not.toBeNull();
  });

  it('is not made at all when one of them funds another goal', async () => {
    const { app, goal, account } = await setup();
    await authed(app, 'PATCH', `/accounts/${account.id}`, { goalId: goal.id });
    const free = await (await authed(app, 'POST', '/accounts', savings)).json();
    const res = await authed(app, 'POST', '/goals', {
      ...car,
      name: 'Bike',
      accountIds: [free.id, account.id],
    });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('account_already_linked');
    expect(await goals(app)).toHaveLength(1);
    expect(await goalOf(app, free.id)).toBeNull();
    expect(await goalOf(app, account.id)).toBe(goal.id);
  });

  it('is not made with an archived account, nor with one that is not there', async () => {
    const app = mk();
    const a = await (await authed(app, 'POST', '/accounts', savings)).json();
    await authed(app, 'POST', `/accounts/${a.id}/archive`);
    const archived = await authed(app, 'POST', '/goals', { ...car, accountIds: [a.id] });
    expect(archived.status).toBe(409);
    expect((await archived.json()).code).toBe('account_archived');
    const stranger = await authed(app, 'POST', '/goals', {
      ...car,
      accountIds: ['11111111-1111-4111-8111-111111111111'],
    });
    expect(stranger.status).toBe(404);
    expect(await goals(app)).toEqual([]);
  });

  it('is made once, however often the same request comes', async () => {
    const app = mk();
    const a = await (await authed(app, 'POST', '/accounts', savings)).json();
    const headers = { 'Idempotency-Key': '7d9f1f0e-3a34-4d0c-9c38-0f3f6f1f8a11' };
    const body = { ...car, accountIds: [a.id] };
    const first = await authed(app, 'POST', '/goals', body, undefined, headers);
    const again = await authed(app, 'POST', '/goals', body, undefined, headers);
    expect(again.status).toBe(201);
    expect((await again.json()).id).toBe((await first.json()).id);
    expect(await goals(app)).toHaveLength(1);
  });
});

describe('the stamp of a goal that was reached', () => {
  const opened = async (app: ReturnType<typeof mk>, amount: string, currency = 'EUR') =>
    (
      await authed(app, 'POST', '/accounts', { ...savings, currency, openingBalance: { amount } })
    ).json();
  const goalNow = async (app: ReturnType<typeof mk>, id: string) =>
    (await authed(app, 'GET', `/goals/${id}`)).json();
  const goal = { name: 'Car', targetAmount: '1000', currency: 'EUR' };

  /* The screen leaves the archive out of the goal, and this stamp is what it calls reached. */
  it('is not put on the strength of an account in the archive', async () => {
    const app = mk();
    const old = await opened(app, '600');
    const next = await opened(app, '500');
    const { id } = await (
      await authed(app, 'POST', '/goals', { ...goal, accountIds: [old.id] })
    ).json();
    await authed(app, 'POST', `/accounts/${old.id}/archive`);
    await authed(app, 'PATCH', `/accounts/${next.id}`, { goalId: id });
    expect((await goalNow(app, id)).achievedAt).toBeNull();

    const last = await opened(app, '500');
    await authed(app, 'PATCH', `/accounts/${last.id}`, { goalId: id });
    expect((await goalNow(app, id)).achievedAt).not.toBeNull();
  });

  /* What a debt in another currency takes back is not known here: there are no rates. */
  it('is not put over a debt in another currency, whichever way the accounts came', async () => {
    const app = mk();
    const enough = await opened(app, '1100');
    const debt = await opened(app, '-900', 'USD');
    const together = await (
      await authed(app, 'POST', '/goals', { ...goal, accountIds: [enough.id, debt.id] })
    ).json();
    expect(together.achievedAt).toBeNull();

    const more = await opened(app, '100');
    await authed(app, 'PATCH', `/accounts/${more.id}`, { goalId: together.id });
    expect((await goalNow(app, together.id)).achievedAt).toBeNull();

    // Put away, it is no part of the goal any more.
    await authed(app, 'POST', `/accounts/${debt.id}/archive`);
    const last = await opened(app, '1');
    await authed(app, 'PATCH', `/accounts/${last.id}`, { goalId: together.id });
    expect((await goalNow(app, together.id)).achievedAt).not.toBeNull();
  });

  it('is put beside money in another currency, which can only add to it', async () => {
    const app = mk();
    const ids = [(await opened(app, '1000')).id, (await opened(app, '5', 'USD')).id];
    const made = await (await authed(app, 'POST', '/goals', { ...goal, accountIds: ids })).json();
    expect(made.achievedAt).not.toBeNull();
  });
});

describe('linking an account to a goal', () => {
  it('links and releases', async () => {
    const { app, goal, account } = await setup();
    const linked = await (
      await authed(app, 'PATCH', `/accounts/${account.id}`, { goalId: goal.id })
    ).json();
    expect(linked.goalId).toBe(goal.id);

    const released = await (
      await authed(app, 'PATCH', `/accounts/${account.id}`, { goalId: null })
    ).json();
    expect(released.goalId).toBeNull();
  });

  it('refuses a goal that belongs to somebody else', async () => {
    const { app, account } = await setup();
    const res = await authed(app, 'PATCH', `/accounts/${account.id}`, {
      goalId: '00000000-0000-0000-0000-000000000000',
    });
    expect(res.status).toBe(404);
  });

  it('refuses an account another goal already holds', async () => {
    const { app, goal, account } = await setup();
    await authed(app, 'PATCH', `/accounts/${account.id}`, { goalId: goal.id });
    const other = await (
      await authed(app, 'POST', '/goals', { name: 'Bike', targetAmount: '500', currency: 'EUR' })
    ).json();

    const res = await authed(app, 'PATCH', `/accounts/${account.id}`, { goalId: other.id });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('account_already_linked');
  });

  it('refuses an archived goal', async () => {
    const { app, goal, account } = await setup();
    await authed(app, 'PATCH', `/goals/${goal.id}`, { archivedAt: '2026-09-21T10:00:00.000Z' });
    const res = await authed(app, 'PATCH', `/accounts/${account.id}`, { goalId: goal.id });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('goal_archived');
  });
});

describe('shared funding', () => {
  it('changes only the legacy link on replay, and refuses a stale set and an unconfirmed share', async () => {
    const { app, goal, account } = await setup();
    const path = '/accounts/' + account.id;
    const before = await (await authed(app, 'PATCH', path, { goalId: goal.id })).json();
    const targetRule = { kind: 'expenses', months: 3 };
    const input = {
      ...car,
      accountIds: [account.id],
      targetRule,
      sharedWith: { [account.id]: [goal.id] },
    };
    const other = await (await authed(app, 'POST', '/goals', input)).json();
    expect(other).toMatchObject({ targetRule, sortOrder: 1, achievedAt: null });
    expect((await authed(app, 'POST', '/goals', input)).status).toBe(409);
    expect(
      (
        await authed(app, 'PATCH', path, { goalIds: [] }, undefined, {
          'Record-Version': before.version,
        })
      ).status,
    ).toBe(409);
    const after = await (await authed(app, 'PATCH', path, { goalId: null })).json();
    expect(after).toMatchObject({ goalIds: [other.id], goalId: other.id });
    const pair = [goal.id, other.id].sort();
    expect(await (await authed(app, 'PATCH', path, { goalIds: pair })).json()).toMatchObject({
      goalIds: pair,
    });
    expect(
      await (await authed(app, 'PATCH', '/goals/' + other.id, { sortOrder: -1 })).json(),
    ).toMatchObject({ sortOrder: -1, targetRule });
    expect(
      (
        await authed(app, 'PATCH', '/goals/' + other.id, {
          archivedAt: new Date().toISOString(),
          releases: [],
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await authed(app, 'PATCH', '/goals/' + other.id, {
          archivedAt: new Date().toISOString(),
          releases: [account.id],
        })
      ).status,
    ).toBe(200);
    expect(await (await authed(app, 'GET', '/accounts')).json()).toMatchObject([
      { goalIds: [goal.id] },
    ]);
  });
  it('checks ownership and rejects ambiguous or invalid inputs', async () => {
    const { app, goal, account } = await setup();
    const path = '/accounts/' + account.id;
    expect((await authed(app, 'PATCH', path, { goalId: null, goalIds: [goal.id] })).status).toBe(
      400,
    );
    expect((await authed(app, 'PATCH', path, { goalIds: [account.id] })).status).toBe(404);
    const rule = { kind: 'income', sourceId: account.id, percent: '10' };
    expect((await authed(app, 'POST', '/goals', { ...car, targetRule: rule })).status).toBe(404);
    expect(
      (
        await authed(app, 'PATCH', '/goals/' + goal.id, {
          targetRule: { ...rule, percent: '100.1' },
        })
      ).status,
    ).toBe(400);
  });
});

it('a parked legacy release cannot clear a later goal made on a free account', async () => {
  const { app, goal, account } = await setup();
  const path = '/accounts/' + account.id;
  await authed(app, 'PATCH', path, { goalId: goal.id });
  await authed(app, 'PATCH', path, { goalId: null });
  const next = await (
    await authed(app, 'POST', '/goals', {
      ...car,
      name: 'Trip',
      accountIds: [account.id],
      sharedWith: {},
    })
  ).json();
  const replayed = await (await authed(app, 'PATCH', path, { goalId: null })).json();
  expect(replayed.goalIds).toEqual([next.id]);
});

it('a legacy link and release replay cannot take over an identical new link', async () => {
  const { app, goal, account } = await setup();
  const path = '/accounts/' + account.id;
  await authed(app, 'PATCH', path, { goalIds: [goal.id] });
  await authed(app, 'PATCH', path, { goalId: goal.id });
  const after = await (await authed(app, 'PATCH', path, { goalId: null })).json();
  expect(after.goalIds).toEqual([goal.id]);
});
it('rejects separate sources on create and target change but not on rename', async () => {
  const { app, goal } = await setup();
  const source = await (
    await authed(app, 'POST', '/income-sources', {
      name: 'Project',
      currency: 'EUR',
      grossAmount: '1000',
      taxRate: '0',
      payDays: [1],
      activeFrom: '2020-01-01',
      separate: true,
    })
  ).json();
  expect(source.id).toBeTruthy();
  const targetRule = { kind: 'income', sourceId: source.id, percent: '10' };
  for (const res of [
    await authed(app, 'POST', '/goals', { ...car, targetRule }),
    await authed(app, 'PATCH', '/goals/' + goal.id, { targetRule }),
  ]) {
    expect((await res.json()).code).toBe('separate_income_source');
  }
  expect((await authed(app, 'PATCH', '/goals/' + goal.id, { name: 'Reserve' })).status).toBe(200);
});
