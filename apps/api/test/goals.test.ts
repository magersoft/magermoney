import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { testDeps } from './helpers/deps.js';
import { authed, OTHER, SECRET } from './helpers/http.js';

const mk = () => createApp(testDeps({ jwtSecret: SECRET }));
const car = { name: 'Car', targetAmount: '10000', currency: 'EUR' };

describe('goals', () => {
  it('creates a goal and lists it', async () => {
    const app = mk();
    const created = await authed(app, 'POST', '/goals', car);
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({
      name: 'Car',
      targetAmount: '10000',
      currency: 'EUR',
      icon: null,
      targetDate: null,
      achievedAt: null,
      archivedAt: null,
    });

    expect(await (await authed(app, 'GET', '/goals')).json()).toHaveLength(1);
  });

  it('refuses a target that is not positive', async () => {
    const app = mk();
    expect((await authed(app, 'POST', '/goals', { ...car, targetAmount: '0' })).status).toBe(400);
    expect((await authed(app, 'POST', '/goals', { ...car, targetAmount: '-1' })).status).toBe(400);
  });

  it('refuses a currency the catalogue does not know', async () => {
    const res = await authed(mk(), 'POST', '/goals', { ...car, currency: 'ZZZ' });
    expect(res.status).toBe(400);
  });

  it('does not serve another user their neighbour goals', async () => {
    const app = mk();
    await authed(app, 'POST', '/goals', car);
    expect(await (await authed(app, 'GET', '/goals', undefined, OTHER)).json()).toEqual([]);
  });

  it('404s an unknown goal', async () => {
    const res = await authed(mk(), 'PATCH', '/goals/00000000-0000-0000-0000-000000000000', {
      name: 'Other',
    });
    expect(res.status).toBe(404);
  });
});

describe('archiving a goal', () => {
  const savings = {
    name: 'Savings',
    bank: 'N26',
    country: 'DE',
    currency: 'EUR',
    kind: 'bank_account',
  };

  it('releases the accounts it held, in one transaction', async () => {
    const app = mk();
    const goal = await (await authed(app, 'POST', '/goals', car)).json();
    const account = await (await authed(app, 'POST', '/accounts', savings)).json();
    await authed(app, 'PATCH', `/accounts/${account.id}`, { goalId: goal.id });

    const archived = await authed(app, 'PATCH', `/goals/${goal.id}`, {
      archivedAt: '2026-09-21T10:00:00.000Z',
    });
    expect(archived.status).toBe(200);
    expect((await archived.json()).archivedAt).toBe('2026-09-21T10:00:00.000Z');

    // There is no GET /accounts/{id}; the list is what the app serves.
    const after = await (await authed(app, 'GET', '/accounts')).json();
    expect(after.find((a: { id: string }) => a.id === account.id).goalId).toBeNull();
  });

  it('stamps achievedAt once and does not clear it when the money leaves', async () => {
    const app = mk();
    const goal = await (
      await authed(app, 'POST', '/goals', { name: 'Phone', targetAmount: '1000', currency: 'EUR' })
    ).json();
    const account = await (
      await authed(app, 'POST', '/accounts', {
        ...savings,
        openingBalance: { amount: '1200' },
      })
    ).json();

    await authed(app, 'PATCH', `/accounts/${account.id}`, { goalId: goal.id });
    const reached = await (await authed(app, 'GET', `/goals/${goal.id}`)).json();
    expect(reached.achievedAt).not.toBeNull();

    await authed(app, 'PATCH', `/accounts/${account.id}`, { goalId: null });
    const still = await (await authed(app, 'GET', `/goals/${goal.id}`)).json();
    expect(still.achievedAt).toBe(reached.achievedAt);
  });

  it('is not reached any more once it aims at another amount, and stays so when only written again', async () => {
    const app = mk();
    const goal = await (
      await authed(app, 'POST', '/goals', { name: 'Phone', targetAmount: '1000', currency: 'EUR' })
    ).json();
    const account = await (
      await authed(app, 'POST', '/accounts', { ...savings, openingBalance: { amount: '1200' } })
    ).json();
    await authed(app, 'PATCH', `/accounts/${account.id}`, { goalId: goal.id });

    /* The form sends every field back, changed or not. */
    const renamed = await (
      await authed(app, 'PATCH', `/goals/${goal.id}`, {
        name: 'New phone',
        targetAmount: '1000.00',
        currency: 'EUR',
      })
    ).json();
    expect(renamed.achievedAt).not.toBeNull();

    const raised = await (
      await authed(app, 'PATCH', `/goals/${goal.id}`, { targetAmount: '5000' })
    ).json();
    expect(raised.achievedAt).toBeNull();
  });

  it('is not reached any more once it is counted in another currency', async () => {
    const app = mk();
    const goal = await (
      await authed(app, 'POST', '/goals', { name: 'Phone', targetAmount: '1000', currency: 'EUR' })
    ).json();
    await authed(app, 'PATCH', `/goals/${goal.id}`, { achievedAt: '2026-09-21T10:00:00.000Z' });
    const moved = await (
      await authed(app, 'PATCH', `/goals/${goal.id}`, { currency: 'USD' })
    ).json();
    expect(moved.achievedAt).toBeNull();
  });

  describe('the mark', () => {
    it('starts unmarked, so a goal made before the choice existed reads the same', async () => {
      const created = await (await authed(mk(), 'POST', '/goals', car)).json();
      expect(created).toMatchObject({ icon: null, color: null });
    });

    it('keeps an emoji and a colour given on create, and changes or clears them on edit', async () => {
      const app = mk();
      const created = await (
        await authed(app, 'POST', '/goals', { ...car, icon: '🚗', color: 'teal' })
      ).json();
      expect(created).toMatchObject({ icon: '🚗', color: 'teal' });

      const recoloured = await (
        await authed(app, 'PATCH', `/goals/${created.id}`, { color: 'pink' })
      ).json();
      expect(recoloured).toMatchObject({ icon: '🚗', color: 'pink' });

      const cleared = await (
        await authed(app, 'PATCH', `/goals/${created.id}`, { icon: null, color: null })
      ).json();
      expect(cleared).toMatchObject({ icon: null, color: null });
    });

    it('refuses a word for an icon and a colour outside the palette', async () => {
      const app = mk();
      expect((await authed(app, 'POST', '/goals', { ...car, icon: 'car' })).status).toBe(400);
      expect((await authed(app, 'POST', '/goals', { ...car, color: '#f00' })).status).toBe(400);
    });
  });
});
