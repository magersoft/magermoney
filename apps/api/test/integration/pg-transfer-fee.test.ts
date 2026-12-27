import { expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { testDeps } from '../helpers/deps.js';
import { authed, SECRET } from '../helpers/http.js';
import { deps, newDbUser, sql, usd } from './helpers.js';

it('keeps an omitted fee but clears it when the whole transfer is explicitly credited', async () => {
  const app = createApp(testDeps({ ...deps, jwtSecret: SECRET }));
  const uid = await newDbUser('task109');
  try {
    const from = await deps.repos.accounts.create(uid, usd('From'), {
      amount: '100',
      recordedAt: '2026-01-01T00:00:00.000Z',
    });
    const to = await deps.repos.accounts.create(uid, usd('To'));
    const created = await authed(
      app,
      'POST',
      '/transfers',
      {
        fromAccountId: from.id,
        toAccountId: to.id,
        amountSent: '10',
        amountReceived: '9',
      },
      uid,
    );
    expect(created.status).toBe(201);
    const { id } = await created.json();
    const patch = (input: object) => authed(app, 'PATCH', `/transfers/${id}`, input, uid);
    const read = async (path: string) => (await authed(app, 'GET', path, undefined, uid)).json();

    expect((await patch({ amountSent: '10' })).status).toBe(200);
    expect(await read('/transfers')).toMatchObject([{ id, amountReceived: '9', fee: '1' }]);
    expect(await read('/accounts')).toContainEqual(
      expect.objectContaining({ id: to.id, balance: '9' }),
    );

    expect((await patch({ amountSent: '10', amountReceived: '10' })).status).toBe(200);
    expect(await read('/transfers')).toMatchObject([
      { id, amountSent: '10', amountReceived: '10', fee: '0' },
    ]);
    const balances = await read('/accounts');
    expect(balances).toContainEqual(expect.objectContaining({ id: from.id, balance: '90' }));
    expect(balances).toContainEqual(expect.objectContaining({ id: to.id, balance: '10' }));
  } finally {
    await sql`delete from auth.users where id = ${uid}`;
  }
});
