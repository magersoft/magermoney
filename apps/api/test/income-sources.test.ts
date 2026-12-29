import { describe, expect, it, vi } from 'vitest';
import { FixedClock } from '@magermoney/domain';
import { createApp } from '../src/app.js';
import { memoryRepos, testDeps } from './helpers/deps.js';
import { authed, OTHER, SECRET } from './helpers/http.js';

const NOW = new Date('2026-09-11T12:00:00.000Z');
const salary = {
  name: 'Salary',
  grossAmount: '1000',
  currency: 'USD',
  taxRate: '0.15',
  commissionRate: '0.1',
  payDays: [25, 10],
  isPrimary: true,
  activeFrom: '2026-01-01',
};

function setup() {
  const repos = memoryRepos();
  const app = createApp(testDeps({ jwtSecret: SECRET, clock: new FixedClock(NOW), repos }));
  return { app, repos };
}
const create = async (app: ReturnType<typeof createApp>, body: object) =>
  authed(app, 'POST', '/income-sources', body);

describe('income sources', () => {
  it('marks a cutoff, guards concurrent edits and clears them only on a changed schedule', async () => {
    const { app } = setup();
    const s = await (await create(app, salary)).json();
    const patch = (input: object, version?: string) =>
      authed(
        app,
        'PATCH',
        '/income-sources/' + s.id,
        input,
        undefined,
        version ? { 'record-version': version } : {},
      );
    const marks = { paidThrough: '2026-09-25' };
    expect(await (await patch(marks, s.version)).json()).toMatchObject(marks);
    expect((await patch(marks, s.version)).status).toBe(200);
    expect((await patch({ paidThrough: null }, s.version)).status).toBe(409);
    expect(await (await patch({ name: 'Job', payDays: [25, 10] })).json()).toMatchObject(marks);
    expect(await (await patch({ activeTo: '2026-09-15' })).json()).toMatchObject(marks);
    expect(await (await patch({ activeTo: null, activeFrom: '2026-10-01' })).json()).toMatchObject(
      marks,
    );
    expect(await (await patch({ activeFrom: '2026-01-01' })).json()).toMatchObject(marks);
    for (const paidThrough of ['2026-09-12', '2025-09-25'])
      expect((await patch({ paidThrough })).status).toBe(400);
    expect(await (await patch({ payDays: [2, 25], ...marks })).json()).toMatchObject({
      paidThrough: null,
    });
    expect(await (await patch(marks)).json()).toMatchObject(marks);
    expect(await (await patch({ payDays: [1, 25] })).json()).toMatchObject({ paidThrough: null });
  });
  it('a receipt and its explicit advance mark succeed or fail together', async () => {
    const { app } = setup();
    const s = await (await create(app, salary)).json();
    const receive = (date: string) =>
      authed(app, 'POST', '/inflows', {
        incomeSourceId: s.id,
        amount: '5',
        receivedOn: '2026-09-11',
        payday: { date, version: s.version },
      });
    expect((await receive('2026-09-10')).status).toBe(400);
    expect((await receive('2026-09-14')).status).toBe(400);
    expect((await receive('2026-09-25')).status).toBe(201);
    expect((await receive('2026-10-10')).status).toBe(409);
    expect(await (await authed(app, 'GET', '/inflows')).json()).toHaveLength(1);
    expect(await (await authed(app, 'GET', '/income-sources')).json()).toMatchObject([
      { paidThrough: '2026-09-25' },
    ]);
  });
  it.each([null, '2026-09-10'])(
    'undo restores the prior cutoff %s together with the receipt, never over a competing edit',
    async (prior) => {
      const { app, repos } = setup();
      const s = await (await create(app, salary)).json();
      const patch = (paidThrough: string | null) =>
        authed(app, 'PATCH', '/income-sources/' + s.id, { paidThrough });
      await patch(prior);
      const receive = async () =>
        (
          await authed(app, 'POST', '/inflows', {
            incomeSourceId: s.id,
            amount: '8',
            receivedOn: '2026-09-11',
            payday: { date: '2026-09-25', payDays: [10, 25], paidThrough: prior },
          })
        ).json();
      const undo = (r: Awaited<ReturnType<typeof receive>>) =>
        authed(
          app,
          'DELETE',
          '/inflows/' + r.id + '?' + new URLSearchParams(r.undoPayday),
          undefined,
          undefined,
          { 'record-version': r.version },
        );
      const first = await receive();
      expect(first.undoPayday).toMatchObject({ previous: prior ?? 'none' });
      for (const previous of ['2026-09-11', '2026-09-25', '2026-10-10']) {
        expect(
          (await undo({ ...first, undoPayday: { ...first.undoPayday, previous } })).status,
        ).toBe(409);
      }
      expect(await (await authed(app, 'GET', '/inflows')).json()).toHaveLength(1);
      const lock = vi.spyOn(repos.incomeSources, 'lockAll');
      const hold = vi.spyOn(repos.incomeSources, 'hold');
      expect((await undo(first)).status).toBe(204);
      expect(lock).toHaveBeenCalledBefore(hold);
      expect(await (await authed(app, 'GET', '/income-sources')).json()).toMatchObject([
        { paidThrough: prior },
      ]);
      expect(await (await authed(app, 'GET', '/inflows')).json()).toHaveLength(0);
      const another = await receive();
      await patch('2026-10-10');
      const refused = await undo(another);
      expect(refused.status).toBe(409);
      expect(await refused.json()).toMatchObject({ code: 'payday_undo_conflict' });
      expect(await (await authed(app, 'GET', '/inflows')).json()).toHaveLength(1);
      expect(await (await authed(app, 'GET', '/income-sources')).json()).toMatchObject([
        { paidThrough: '2026-10-10' },
      ]);
    },
  );
  it('replays advances over a rename and a prior receipt but refuses a conflicting cutoff or schedule', async () => {
    const { app } = setup();
    const s = await (await create(app, salary)).json();
    const patch = (input: object) => authed(app, 'PATCH', '/income-sources/' + s.id, input);
    const receive = (date: string, paidThrough: string | null) =>
      authed(app, 'POST', '/inflows', {
        incomeSourceId: s.id,
        amount: '8',
        receivedOn: '2026-09-05',
        payday: { date, payDays: [25, 10], paidThrough },
      });
    await patch({ name: 'Studio' });
    expect((await receive('2026-09-10', null)).status).toBe(201);
    expect((await receive('2026-09-25', '2026-09-10')).status).toBe(201);
    expect((await receive('2026-10-10', null)).status).toBe(409);
    await patch({ payDays: [5, 10] });
    expect((await receive('2026-10-10', null)).status).toBe(409);
    expect(await (await authed(app, 'GET', '/inflows')).json()).toHaveLength(2);
  });
  it('creates a source, sorts its pay days, derives the monthly net and lists it', async () => {
    const { app } = setup();
    const res = await create(app, salary);
    expect(res.status).toBe(201);
    const dto = await res.json();
    expect(dto).toMatchObject({
      name: 'Salary',
      grossAmount: '1000',
      currency: 'USD',
      payDays: [10, 25],
      isPrimary: true,
      activeFrom: '2026-01-01',
      activeTo: null,
      defaultAccountId: null,
      netMonthly: '765',
    });
    expect(dto.userId).toBeUndefined();
    const list = await (await authed(app, 'GET', '/income-sources')).json();
    expect(list).toHaveLength(1);
    expect(await (await authed(app, 'GET', '/income-sources', undefined, OTHER)).json()).toEqual(
      [],
    );
  });

  it('keeps a single primary source and lists it first', async () => {
    const { app } = setup();
    const first = await (await create(app, { ...salary, name: 'B first' })).json();
    const second = await (await create(app, { ...salary, name: 'A second' })).json();
    let list = await (await authed(app, 'GET', '/income-sources')).json();
    expect(list.map((s: { name: string; isPrimary: boolean }) => [s.name, s.isPrimary])).toEqual([
      ['A second', true],
      ['B first', false],
    ]);
    const back = await authed(app, 'PATCH', `/income-sources/${first.id}`, { isPrimary: true });
    expect(back.status).toBe(200);
    list = await (await authed(app, 'GET', '/income-sources')).json();
    expect(
      list.filter((s: { isPrimary: boolean }) => s.isPrimary).map((s: { id: string }) => s.id),
    ).toEqual([first.id]);
    expect(second.isPrimary).toBe(true);
  });

  it('locks the user’s sources on every edit, so a patch that never mentions the flag keeps it', async () => {
    const { app, repos } = setup();
    const order: string[] = [];
    const lockAll = repos.incomeSources.lockAll.bind(repos.incomeSources);
    repos.incomeSources.lockAll = async () => {
      order.push('lock');
      await lockAll();
    };
    const findById = repos.incomeSources.findById.bind(repos.incomeSources);
    repos.incomeSources.findById = async (userId: string, id: string) => {
      order.push('read');
      return findById(userId, id);
    };
    const dto = await (await create(app, salary)).json();
    order.length = 0;
    // Renaming the primary source says nothing about `isPrimary`, and the merge
    // re-writes the flag it read. Under a concurrent promotion that read is stale
    // unless it happens inside the lock, so the lock is taken before it, always.
    const renamed = await authed(app, 'PATCH', `/income-sources/${dto.id}`, { name: 'Renamed' });
    expect(renamed.status).toBe(200);
    expect(await renamed.json()).toMatchObject({ name: 'Renamed', isPrimary: true });
    // `countInflows` reads again later; what matters is that nothing precedes the lock.
    expect(order.slice(0, 2)).toEqual(['lock', 'read']);
  });

  it('refuses an unknown currency, a foreign default account and a period that ends before it starts', async () => {
    const { app } = setup();
    const unknown = await create(app, { ...salary, currency: 'XYZ' });
    expect(unknown.status).toBe(400);
    expect((await unknown.json()).code).toBe('UNKNOWN_CURRENCY');
    const foreign = await create(app, {
      ...salary,
      defaultAccountId: '99999999-9999-4999-8999-999999999999',
    });
    expect(foreign.status).toBe(400);
    expect((await foreign.json()).code).toBe('default_account_not_found');
    expect((await create(app, { ...salary, activeTo: '2025-12-31' })).status).toBe(400);
    expect((await create(app, { ...salary, taxRate: '1' })).status).toBe(400);
    expect((await create(app, { ...salary, payDays: [32] })).status).toBe(400);
    expect((await create(app, { ...salary, grossAmount: '-1' })).status).toBe(400);
  });

  it('starts a source today when no start date is sent', async () => {
    const { app } = setup();
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { activeFrom: _from, ...noStart } = salary;
    const dto = await (await create(app, noStart)).json();
    expect(dto.activeFrom).toBe('2026-09-11');
  });

  it('accepts the caller’s own account as the default account', async () => {
    const { app } = setup();
    const acc = await (
      await authed(app, 'POST', '/accounts', {
        name: 'Main',
        bank: 'Bank',
        country: 'RU',
        currency: 'USD',
        kind: 'bank_account',
        isSpending: true,
      })
    ).json();
    const dto = await (await create(app, { ...salary, defaultAccountId: acc.id })).json();
    expect(dto.defaultAccountId).toBe(acc.id);
    const cleared = await (
      await authed(app, 'PATCH', `/income-sources/${dto.id}`, { defaultAccountId: null })
    ).json();
    expect(cleared.defaultAccountId).toBeNull();
  });

  it('ends a source through activeTo and keeps the rest of the row', async () => {
    const { app } = setup();
    const dto = await (await create(app, salary)).json();
    const ended = await authed(app, 'PATCH', `/income-sources/${dto.id}`, {
      activeTo: '2026-09-30',
    });
    expect(ended.status).toBe(200);
    expect(await ended.json()).toMatchObject({
      activeTo: '2026-09-30',
      payDays: [10, 25],
      grossAmount: '1000',
    });
    // Only the merged row is inverted, so the contract lets it through and the use case answers.
    const bad = await authed(app, 'PATCH', `/income-sources/${dto.id}`, { activeTo: '2025-01-01' });
    expect(bad.status).toBe(400);
    expect((await bad.json()).code).toBe('active_period_invalid');
  });

  it('refuses to change the currency or delete a source that has inflows', async () => {
    const { app, repos } = setup();
    const dto = await (await create(app, salary)).json();
    repos.incomeSources.inflowCountOf = (id) => (id === dto.id ? 2 : 0);
    const currency = await authed(app, 'PATCH', `/income-sources/${dto.id}`, { currency: 'EUR' });
    expect(currency.status).toBe(409);
    expect((await currency.json()).code).toBe('source_has_inflows');
    expect(
      (await authed(app, 'PATCH', `/income-sources/${dto.id}`, { name: 'Renamed' })).status,
    ).toBe(200);
    const del = await authed(app, 'DELETE', `/income-sources/${dto.id}`);
    expect(del.status).toBe(409);
    expect((await del.json()).code).toBe('source_has_inflows');
  });

  it('deletes a source without inflows and answers 404 for strangers and unknown ids', async () => {
    const { app } = setup();
    const dto = await (await create(app, salary)).json();
    expect(
      (await authed(app, 'PATCH', `/income-sources/${dto.id}`, { name: 'X' }, OTHER)).status,
    ).toBe(404);
    expect(
      (await authed(app, 'DELETE', `/income-sources/${dto.id}`, undefined, OTHER)).status,
    ).toBe(404);
    expect((await authed(app, 'DELETE', `/income-sources/${dto.id}`)).status).toBe(204);
    expect((await authed(app, 'DELETE', `/income-sources/${dto.id}`)).status).toBe(404);
    expect((await authed(app, 'PATCH', `/income-sources/${dto.id}`, { name: 'X' })).status).toBe(
      404,
    );
  });

  it('requires a session', async () => {
    const { app } = setup();
    expect((await app.request('/income-sources')).status).toBe(401);
  });
});
