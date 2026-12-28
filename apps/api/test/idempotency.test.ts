import { describe, expect, it } from 'vitest';
import type { Clock } from '@magermoney/domain';
import { createApp } from '../src/app.js';
import { testDeps } from './helpers/deps.js';
import { authed, OTHER, SECRET, UID } from './helpers/http.js';

const KEY = '0f8d3c1e-5b7a-4c2d-9e6f-1a2b3c4d5e6f';
const OTHER_KEY = '7c6b5a49-3827-4165-a4b3-c2d1e0f9a8b7';

/** A clock the test can move forward, to watch a key outlive its thirty days. */
class MovableClock implements Clock {
  constructor(private at: Date) {}
  now() {
    return new Date(this.at);
  }
  today() {
    return this.at.toISOString().slice(0, 10);
  }
  set(at: Date) {
    this.at = at;
  }
}

const base = { bank: 'Kapital', country: 'UZ', kind: 'bank_account', isSpending: false };

async function setup() {
  const clock = new MovableClock(new Date('2026-09-11T12:00:00.000Z'));
  const app = createApp(testDeps({ jwtSecret: SECRET, clock }));
  const account = async (name: string, amount: string, uid = UID) =>
    (
      await authed(
        app,
        'POST',
        '/accounts',
        {
          ...base,
          name,
          currency: 'USD',
          openingBalance: { amount, recordedAt: '2026-09-01T00:00:00.000Z' },
        },
        uid,
      )
    ).json() as Promise<{ id: string }>;
  const source = async (uid = UID) =>
    (
      await authed(
        app,
        'POST',
        '/income-sources',
        { name: 'Salary', grossAmount: '1000', currency: 'USD', activeFrom: '2026-01-01' },
        uid,
      )
    ).json() as Promise<{ id: string }>;
  return { app, clock, account, source };
}

type App = Awaited<ReturnType<typeof setup>>['app'];

/** The same POST, sent the way a retry sends it: same body, same key. */
const send = (app: App, path: string, body: object, key?: string, uid = UID) =>
  authed(app, 'POST', path, body, uid, key ? { 'idempotency-key': key } : {});

const count = async (app: App, path: string, uid = UID) =>
  ((await (await authed(app, 'GET', path, undefined, uid)).json()) as unknown[]).length;

const balanceOf = async (app: App, id: string) =>
  (
    (await (await authed(app, 'GET', '/accounts')).json()) as { id: string; balance: string }[]
  ).find((a) => a.id === id)?.balance;

describe('a create repeated with the same Idempotency-Key', () => {
  it('records a balance once and answers the repeat with the first response', async () => {
    const { app, account } = await setup();
    const acc = await account('Main', '100');
    const path = `/accounts/${acc.id}/balances`;

    const first = await send(app, path, { amount: '250' }, KEY);
    const repeat = await send(app, path, { amount: '250' }, KEY);

    expect(first.status).toBe(201);
    expect(repeat.status).toBe(201);
    expect(await repeat.json()).toEqual(await first.json());
    expect(repeat.headers.get('idempotent-replayed')).toBe('true');
    expect(first.headers.get('idempotent-replayed')).toBeNull();
    // The opening balance and the one recorded entry: nothing from the repeat.
    expect(await count(app, `${path}?limit=50`)).toBe(2);
  });

  it('moves money once for a repeated transfer, even though the repeat could no longer pass its checks', async () => {
    const { app, account } = await setup();
    const from = await account('From', '100');
    const to = await account('To', '0');
    const body = { fromAccountId: from.id, toAccountId: to.id, amountSent: '70' };

    const first = await send(app, '/transfers', body, KEY);
    // Run again, these 70 would overdraw the 30 left: only a replay answers 201.
    const repeat = await send(app, '/transfers', body, KEY);

    expect(first.status).toBe(201);
    expect(repeat.status).toBe(201);
    expect(await repeat.json()).toEqual(await first.json());
    expect(await count(app, '/transfers')).toBe(1);
    expect(await balanceOf(app, from.id)).toBe('30');
    expect(await balanceOf(app, to.id)).toBe('70');
  });

  it('credits an inflow once', async () => {
    const { app, account, source } = await setup();
    const acc = await account('Main', '100');
    const salary = await source();
    const body = { incomeSourceId: salary.id, amount: '500', accountId: acc.id };

    const first = await send(app, '/inflows', body, KEY);
    const repeat = await send(app, '/inflows', body, KEY);

    expect(first.status).toBe(201);
    expect(repeat.status).toBe(201);
    expect(await repeat.json()).toEqual(await first.json());
    expect(await count(app, '/inflows')).toBe(1);
    expect(await balanceOf(app, acc.id)).toBe('600');
  });
});

describe('what a key does not cover', () => {
  it('refuses the same key with a different body, and writes nothing for it', async () => {
    const { app, account } = await setup();
    const acc = await account('Main', '100');
    const path = `/accounts/${acc.id}/balances`;
    await send(app, path, { amount: '250' }, KEY);

    const reused = await send(app, path, { amount: '300' }, KEY);

    expect(reused.status).toBe(422);
    expect(await reused.json()).toMatchObject({ code: 'idempotency_key_reused' });
    expect(await count(app, `${path}?limit=50`)).toBe(2);
    expect(await balanceOf(app, acc.id)).toBe('250');
  });

  /* The person changed the amount after a lost answer: the app can take them to what was saved. */
  it('names the record the key has already made, and nothing of what is in it', async () => {
    const { app, account, source } = await setup();
    const acc = await account('Main', '100');
    const { id: incomeSourceId } = await source();
    const body = { incomeSourceId, amount: '500', accountId: acc.id };
    const first = await (await send(app, '/inflows', body, KEY)).json();

    const reused = await send(app, '/inflows', { ...body, amount: '600' }, KEY);

    expect(reused.status).toBe(422);
    expect((await reused.json()).saved).toEqual({
      id: first.id,
      incomeSourceId,
      accountId: acc.id,
    });
  });

  it('refuses the same key on another endpoint', async () => {
    const { app, account } = await setup();
    const a = await account('A', '100');
    const b = await account('B', '100');
    await send(app, `/accounts/${a.id}/balances`, { amount: '250' }, KEY);

    const elsewhere = await send(app, `/accounts/${b.id}/balances`, { amount: '250' }, KEY);

    expect(elsewhere.status).toBe(422);
    expect(await balanceOf(app, b.id)).toBe('100');
  });

  it('writes twice without a key, as before', async () => {
    const { app, account } = await setup();
    const acc = await account('Main', '100');
    const path = `/accounts/${acc.id}/balances`;

    await send(app, path, { amount: '250' });
    await send(app, path, { amount: '250' });

    expect(await count(app, `${path}?limit=50`)).toBe(3);
  });

  it('does not remember a refusal: the repeat runs again and may succeed', async () => {
    const { app, account } = await setup();
    const from = await account('From', '10');
    const to = await account('To', '0');
    const body = { fromAccountId: from.id, toAccountId: to.id, amountSent: '70' };

    const refused = await send(app, '/transfers', body, KEY);
    expect(refused.status).toBe(400);
    await send(app, `/accounts/${from.id}/balances`, { amount: '100' });
    const repeat = await send(app, '/transfers', body, KEY);

    expect(repeat.status).toBe(201);
    expect(repeat.headers.get('idempotent-replayed')).toBeNull();
    expect(await count(app, '/transfers')).toBe(1);
  });

  it("never answers with another person's response, nor refuses their key", async () => {
    const { app, account } = await setup();
    const mine = await account('Mine', '100');
    const theirs = await account('Theirs', '100', OTHER);
    await send(app, `/accounts/${mine.id}/balances`, { amount: '250' }, KEY);

    const res = await send(app, `/accounts/${theirs.id}/balances`, { amount: '250' }, KEY, OTHER);

    expect(res.status).toBe(201);
    expect(res.headers.get('idempotent-replayed')).toBeNull();
    expect(await count(app, `/accounts/${theirs.id}/balances?limit=50`, OTHER)).toBe(2);
  });

  it('forgets a key after thirty days', async () => {
    const { app, clock, account } = await setup();
    const acc = await account('Main', '100');
    const path = `/accounts/${acc.id}/balances`;
    await send(app, path, { amount: '250', recordedAt: '2026-09-11T00:00:00.000Z' }, KEY);

    clock.set(new Date('2026-10-12T12:00:00.000Z'));
    const late = await send(
      app,
      path,
      { amount: '250', recordedAt: '2026-09-11T00:00:00.000Z' },
      KEY,
    );

    expect(late.status).toBe(201);
    expect(late.headers.get('idempotent-replayed')).toBeNull();
    expect(await count(app, `${path}?limit=50`)).toBe(3);
  });

  it('keeps a key for the whole thirty days', async () => {
    const { app, clock, account } = await setup();
    const acc = await account('Main', '100');
    const path = `/accounts/${acc.id}/balances`;
    const body = { amount: '250', recordedAt: '2026-09-11T00:00:00.000Z' };
    await send(app, path, body, KEY);

    clock.set(new Date('2026-10-10T12:00:00.000Z'));
    const repeat = await send(app, path, body, KEY);

    expect(repeat.headers.get('idempotent-replayed')).toBe('true');
    expect(await count(app, `${path}?limit=50`)).toBe(2);
  });

  it('rejects a key that is not a UUID', async () => {
    const { app, account } = await setup();
    const acc = await account('Main', '100');

    const res = await send(app, `/accounts/${acc.id}/balances`, { amount: '250' }, 'not-a-uuid');

    expect(res.status).toBe(400);
    expect(await count(app, `/accounts/${acc.id}/balances?limit=50`)).toBe(1);
  });

  it('treats two keys as two intents', async () => {
    const { app, account } = await setup();
    const acc = await account('Main', '100');
    const path = `/accounts/${acc.id}/balances`;

    await send(app, path, { amount: '250' }, KEY);
    await send(app, path, { amount: '250' }, OTHER_KEY);

    expect(await count(app, `${path}?limit=50`)).toBe(3);
  });
});

/**
 * Every other create rides the same automatic retry on the client, so a lost
 * answer would duplicate any of them. Each case makes what the create needs,
 * then names the create and the list that shows its rows.
 */
const otherCreates: {
  name: string;
  prepare: (app: App) => Promise<{ path: string; body: object; list: string }>;
}[] = [
  {
    name: 'an account',
    prepare: async () => ({
      path: '/accounts',
      body: { ...base, name: 'Main', currency: 'USD', openingBalance: { amount: '100' } },
      list: '/accounts',
    }),
  },
  {
    name: 'an income source',
    prepare: async () => ({
      path: '/income-sources',
      body: { name: 'Salary', grossAmount: '1000', currency: 'USD', activeFrom: '2026-01-01' },
      list: '/income-sources',
    }),
  },
  {
    name: 'an expense category',
    prepare: async () => ({
      path: '/expense-categories',
      body: { name: 'Housing' },
      list: '/expense-categories',
    }),
  },
  {
    name: 'an expense, with the category it brings along',
    prepare: async () => ({
      path: '/expenses',
      body: {
        categoryName: 'Housing',
        name: 'Rent',
        amount: '900.00',
        currency: 'EUR',
        period: 'monthly',
        billingDay: 5,
        isEssential: true,
        activeFrom: '2026-01-01',
      },
      list: '/expenses',
    }),
  },
  {
    name: 'a budget',
    prepare: async () => ({
      path: '/budgets',
      body: { name: 'Groceries', monthlyLimit: '1000.00', currency: 'EUR' },
      list: '/budgets',
    }),
  },
  {
    name: 'a goal',
    prepare: async () => ({
      path: '/goals',
      body: { name: 'Car', targetAmount: '10000', currency: 'EUR' },
      list: '/goals',
    }),
  },
  {
    name: 'an asset',
    prepare: async () => ({
      path: '/assets',
      body: { name: 'BMW 530e', currency: 'EUR', countsInTotal: true },
      list: '/assets',
    }),
  },
  {
    name: 'a valuation',
    prepare: async (app) => {
      const asset = (await (
        await authed(app, 'POST', '/assets', { name: 'BMW', currency: 'EUR', countsInTotal: true })
      ).json()) as { id: string };
      return {
        path: `/assets/${asset.id}/valuations`,
        body: { value: '28000', valuedOn: '2026-01-01' },
        list: `/assets/${asset.id}/valuations`,
      };
    },
  },
];

describe('every other create, repeated with the same key', () => {
  it.each(otherCreates)(
    'writes $name once and answers the repeat with the first response',
    async ({ prepare }) => {
      const { app } = await setup();
      const { path, body, list } = await prepare(app);
      const before = await count(app, list);

      const first = await send(app, path, body, KEY);
      const repeat = await send(app, path, body, KEY);

      expect(first.status).toBe(201);
      expect(repeat.status).toBe(201);
      expect(repeat.headers.get('idempotent-replayed')).toBe('true');
      expect(await repeat.json()).toEqual(await first.json());
      expect(await count(app, list)).toBe(before + 1);
    },
  );
});
