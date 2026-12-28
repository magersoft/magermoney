import { describe, expect, it } from 'vitest';
import { FixedClock } from '@magermoney/domain';
import { createApp } from '../src/app.js';
import { testDeps } from './helpers/deps.js';
import { authed, OTHER, SECRET } from './helpers/http.js';

const NOW = new Date('2026-09-11T12:00:00.000Z');
const alfa = {
  name: 'Alfa',
  bank: 'Alfa',
  country: 'RU',
  currency: 'RUB',
  kind: 'cash',
  isSpending: false,
};

async function setup() {
  const app = createApp(testDeps({ jwtSecret: SECRET, clock: new FixedClock(NOW) }));
  const acc = await (
    await authed(app, 'POST', '/accounts', {
      ...alfa,
      openingBalance: { amount: '100', recordedAt: '2026-09-01T00:00:00.000Z' },
    })
  ).json();
  return { app, acc };
}

describe('balances', () => {
  it('records a balance dated now, updates the account balance, and lists newest first', async () => {
    const { app, acc } = await setup();
    const res = await authed(app, 'POST', `/accounts/${acc.id}/balances`, {
      amount: '120.5',
      note: 'salary',
    });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({
      amount: '120.5',
      recordedAt: NOW.toISOString(),
      origin: 'manual',
      transferId: null,
    });
    const [a] = await (await authed(app, 'GET', '/accounts')).json();
    expect(a.balance).toBe('120.5');
    const list = await (await authed(app, 'GET', `/accounts/${acc.id}/balances?limit=1`)).json();
    expect(list).toHaveLength(1);
    expect(list[0].amount).toBe('120.5');
    const older = await (
      await authed(
        app,
        'GET',
        `/accounts/${acc.id}/balances?limit=1&before=${encodeURIComponent(`${list[0].recordedAt}|${list[0].id}`)}`,
      )
    ).json();
    expect(older[0].amount).toBe('100');
  });
  it('a backdated entry keeps the current balance', async () => {
    const { app, acc } = await setup();
    await authed(app, 'POST', `/accounts/${acc.id}/balances`, {
      amount: '50',
      recordedAt: '2026-08-01T00:00:00.000Z',
    });
    const [a] = await (await authed(app, 'GET', '/accounts')).json();
    expect(a.balance).toBe('100');
  });
  it('rejects the future and other people', async () => {
    const { app, acc } = await setup();
    expect(
      (
        await (
          await authed(app, 'POST', `/accounts/${acc.id}/balances`, {
            amount: '1',
            recordedAt: '2027-01-01T00:00:00.000Z',
          })
        ).json()
      ).code,
    ).toBe('recorded_in_future');
    expect(
      (await authed(app, 'POST', `/accounts/${acc.id}/balances`, { amount: '1' }, OTHER)).status,
    ).toBe(404);
    expect(
      (await authed(app, 'GET', `/accounts/${acc.id}/balances`, undefined, OTHER)).status,
    ).toBe(404);
  });
  it('edits and deletes only the latest manual entry', async () => {
    const { app, acc } = await setup();
    const [first] = await (await authed(app, 'GET', `/accounts/${acc.id}/balances`)).json();
    const edited = await authed(app, 'PATCH', `/balances/${first.id}`, { amount: '101' });
    expect(edited.status).toBe(200);
    const second = await (
      await authed(app, 'POST', `/accounts/${acc.id}/balances`, { amount: '200' })
    ).json();
    const stale = await authed(app, 'PATCH', `/balances/${first.id}`, { amount: '102' });
    expect(stale.status).toBe(409);
    expect((await stale.json()).code).toBe('entry_not_latest');
    expect((await authed(app, 'DELETE', `/balances/${first.id}`)).status).toBe(409);
    expect((await authed(app, 'DELETE', `/balances/${second.id}`)).status).toBe(204);
    const [a] = await (await authed(app, 'GET', '/accounts')).json();
    expect(a.balance).toBe('101');
    expect((await authed(app, 'DELETE', `/balances/${second.id}`)).status).toBe(404);
  });
  it('refuses to edit the latest entry to a date before the previous one', async () => {
    const { app, acc } = await setup();
    const second = await (
      await authed(app, 'POST', `/accounts/${acc.id}/balances`, { amount: '200' })
    ).json();
    const tooEarly = await authed(app, 'PATCH', `/balances/${second.id}`, {
      recordedAt: '2026-08-15T00:00:00.000Z',
    });
    expect(tooEarly.status).toBe(400);
    expect((await tooEarly.json()).code).toBe('recorded_before_previous');
    const ok = await authed(app, 'PATCH', `/balances/${second.id}`, {
      recordedAt: '2026-09-05T00:00:00.000Z',
    });
    expect(ok.status).toBe(200);
  });

  it('keeps every balance that had not changed, and takes the age from the last of them', async () => {
    const clock = {
      at: NOW,
      now: () => clock.at,
      today: () => clock.at.toISOString().slice(0, 10),
    };
    const app = createApp(testDeps({ jwtSecret: SECRET, clock }));
    const written = '2026-08-01T00:00:00.000Z';
    const { id } = await (
      await authed(app, 'POST', '/accounts', {
        ...alfa,
        openingBalance: { amount: '100', recordedAt: written },
      })
    ).json();
    const confirm = async (day: string) => {
      clock.at = new Date(`2026-09-${day}T12:00:00.000Z`);
      return (await authed(app, 'POST', `/accounts/${id}/balances`, { amount: '100' })).json();
    };
    const read = async () => {
      const [a] = await (await authed(app, 'GET', '/accounts')).json();
      const list = await (await authed(app, 'GET', `/accounts/${id}/balances`)).json();
      return [a.balance, a.balanceDeclaredAt, list.length];
    };
    expect(await read()).toEqual(['100', written, 1]);
    const first = await confirm('11');
    const second = await confirm('20');
    expect(await read()).toEqual(['100', '2026-09-20T12:00:00.000Z', 3]);
    expect((await authed(app, 'DELETE', `/balances/${second.id}`)).status).toBe(204);
    expect(await read()).toEqual(['100', '2026-09-11T12:00:00.000Z', 2]);
    expect((await authed(app, 'DELETE', `/balances/${first.id}`)).status).toBe(204);
    expect(await read()).toEqual(['100', written, 1]);
  });

  /** The round over old balances says when it had the account before it (TASK-166). */
  describe('for an account that has gone to the archive', () => {
    const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString();
    async function archived() {
      const { app, acc } = await setup();
      await authed(app, 'POST', `/accounts/${acc.id}/archive`);
      const record = (body: object, headers?: Record<string, string>) =>
        authed(app, 'POST', `/accounts/${acc.id}/balances`, body, undefined, headers);
      const count = async () =>
        (await (await authed(app, 'GET', `/accounts/${acc.id}/balances`)).json()).length;
      return { app, acc, record, count };
    }

    it.each([0, 60_000])('takes none made %i ms after that', async (later) => {
      const { record, count } = await archived();
      const res = await record({ amount: '100', activeAt: at(later) });
      expect(res.status).toBe(409);
      expect((await res.json()).code).toBe('account_archived_meanwhile');
      expect(await count()).toBe(1);
    });
    it('takes one made before that, which waited on the device for a connection', async () => {
      const { app, record, count } = await archived();
      expect((await record({ amount: '120', activeAt: at(-60_000) })).status).toBe(201);
      expect(await count()).toBe(2);
      const [a] = await (await authed(app, 'GET', '/accounts')).json();
      expect(a).toMatchObject({ balance: '120', archivedAt: NOW.toISOString() });
    });
    it('takes one that says nothing of it: written on the screen of the account itself', async () => {
      const { record, count } = await archived();
      expect((await record({ amount: '120' })).status).toBe(201);
      expect(await count()).toBe(2);
    });
    it('takes the refused one again once the account is back', async () => {
      const { app, acc, record, count } = await archived();
      const key = { 'Idempotency-Key': crypto.randomUUID() };
      const body = { amount: '120', activeAt: at(1000) };
      expect((await record(body, key)).status).toBe(409);
      await authed(app, 'POST', `/accounts/${acc.id}/unarchive`);
      expect((await record(body, key)).status).toBe(201);
      expect(await count()).toBe(2);
    });
    it('answers the repeat of one that was saved before that with what was saved', async () => {
      const { app, acc } = await setup();
      const key = { 'Idempotency-Key': crypto.randomUUID() };
      const path = `/accounts/${acc.id}/balances`;
      const body = { amount: '120', activeAt: at(1000) };
      const first = await (await authed(app, 'POST', path, body, undefined, key)).json();
      await authed(app, 'POST', `/accounts/${acc.id}/archive`);
      const again = await authed(app, 'POST', path, body, undefined, key);
      expect(again.status).toBe(201);
      expect(await again.json()).toEqual(first);
    });
  });
});
