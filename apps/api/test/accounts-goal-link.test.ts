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
