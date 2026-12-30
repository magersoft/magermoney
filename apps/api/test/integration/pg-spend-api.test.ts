import { Decimal } from '@magermoney/domain';
import { expect, it, vi } from 'vitest';
import { PgRateRepository } from '../../src/modules/rates/infrastructure/pg-rate-repository.js';
import { type BalanceEntryDto, type SpendDto, type SpendsPage } from '@magermoney/contracts';
import { reconcile } from '../../src/modules/spends/application/reconcile.js';
import { createApp } from '../../src/app.js';
import { testDeps } from '../helpers/deps.js';
import { authed, SECRET } from '../helpers/http.js';
import { deps, sql, usd } from './helpers.js';

import { fixture, day, key, version, result, budget, income } from './spend-fixture.js';
it('keeps the effective manual balance under movements and skips late entries', async () => {
  const { a, uid, account, balance } = await fixture('100');
  const start = await account();
  expect(start.current?.id).toBeTruthy();
  expect(start.stated).toMatchObject({ ...start.current, amount: '100' });
  await sql`insert into balance_entries(user_id,account_id,amount,recorded_at,origin,spent)
     values (${uid},${a.id},82,'2026-12-29','spend',18)`;
  for (const amount of ['82', '100']) {
    expect((await balance(amount, '2026-12-28T00:00:00.000Z')).fell).toBeNull();
    expect((await account()).stated).toEqual(start.stated);
  }
  expect((await account()).balanceDeclaredAt).toBe('2026-12-28T00:00:00.000Z');
  expect((await balance('70')).fell).toBe('12');
});
async function dining(p: Awaited<ReturnType<typeof fixture>>) {
  const b = await budget(p, 'Dining', p.a.currency, '300');
  const budgetId = b.id;
  await p.create({ amount: '163.77', way: 'counted', budgetId, spentOn: '2026-12-25' });
  const remaining = async () => {
    const budgets = await result<{ id: string; monthlyLimit: string; spends: { total: string } }[]>(
      p.api('GET', '/budgets'),
      200,
    );
    const row = budgets.find((r) => r.id === budgetId)!;
    return new Decimal(row.monthlyLimit).minus(row.spends.total).toFixed(2);
  };
  expect(await remaining()).toBe('136.23');
  return { budgetId, remaining };
}

it('B1, C1, C2: adjusts only the missing movement and refunds it once', async () => {
  const p = await fixture();
  const { account, create, edit, remove, uid, a } = p;
  const { budgetId, remaining } = await dining(p);
  const first = await create({ budgetId });
  expect(await remaining()).toBe('118.23');
  expect((await account()).balance).toBe('1394.9');
  await create({ amount: '30', budgetId: (await budget(p)).id });
  expect((await account()).balance).toBe('1364.9');
  const changed = await edit(first, { amount: '25' });
  expect((await account()).balance).toBe('1357.9');
  expect(await remaining()).toBe('111.23');
  expect((await remove(changed)).status).toBe(204);
  expect((await account()).balance).toBe('1382.9');
  expect(await remaining()).toBe('136.23');
  const entries = () => deps.repos.balances.listByAccount(uid, a.id, 100);
  const before = await entries();
  expect(before.map((e) => e.spent)).toEqual(['-25', '7', '30', '18', null]);
  await deps.uow(async (repos) => {
    const [locked] = await repos.accounts.lock(uid, [a.id]);
    await (await reconcile(repos, uid, locked!))._unsafeUnwrap()();
  });
  expect(await entries()).toEqual(before);
});

it('C3–C5: a later statement absorbs a spend, but cannot go after even a date-only edit', async () => {
  const p = await fixture();
  const { api, account, create, balance, edit } = p;
  const { budgetId, remaining } = await dining(p);
  const first = await create({ budgetId });
  const undo = await balance('1300');
  expect((await api('DELETE', '/balances/' + undo.id, undefined, version(undo))).status).toBe(204);
  expect((await account()).balance).toBe('1394.9');
  expect(await remaining()).toBe('118.23');
  const held = await balance('1300');
  const moved = await edit(first, { spentOn: '2026-12-25' });
  expect(moved.knownAt).toBe(first.knownAt);
  expect(
    (
      await result<{ code: string }>(
        api('DELETE', '/balances/' + held.id, undefined, version(held)),
        409,
      )
    ).code,
  ).toBe('balance_has_spends');
  await edit(moved, { amount: '25' });
  expect(await remaining()).toBe('111.23');
  expect((await api('DELETE', '/balances/' + held.id, undefined, version(held))).status).toBe(409);
  expect((await account()).balance).toBe('1300');
  const top = await balance('1320');
  expect((await api('DELETE', '/balances/' + top.id, undefined, version(top))).status).toBe(204);
  const later = await account();
  expect(
    (
      await result<{ code: string }>(
        api('PATCH', '/balances/' + held.id, { recordedAt: first.createdAt }, version(held)),
        409,
      )
    ).code,
  ).toBe('balance_has_spends');
  expect(await account()).toEqual(later);
  expect(
    (await api('PATCH', '/balances/' + held.id, { amount: '1320', note: 'Fixed' }, version(held)))
      .status,
  ).toBe(200);
  expect((await account()).balance).toBe('1320');
  expect(await remaining()).toBe('111.23');
});

it('B2: counted, idempotency, stale seen and the queued exception', async () => {
  const p = await fixture();
  const { account, api, quick, create } = p;
  const { budgetId, remaining } = await dining(p);
  const original = await quick({ budgetId, way: 'counted', spentOn: '2026-12-25' });
  const headers = key();
  const post = (body: object, h: Record<string, string>) => api('POST', '/spends', body, h);
  expect((await post(original, {})).status).toBe(400);
  const saved = await result<SpendDto>(post(original, headers));
  expect(await remaining()).toBe('118.23');
  expect((await account()).balance).toBe('1412.90');
  await create();
  expect(await result(post(original, headers))).toEqual(saved);
  expect((await post({ ...original, seen: (await quick()).seen }, headers)).status).toBe(422);
  expect((await post(original, key())).status).toBe(409);
  expect((await post({ ...original, queued: true }, key())).status).toBe(201);
});

it('a fallback deployment reads the journal and protects it with spend writes off', async () => {
  const { uid, a, create, quick, api } = await fixture();
  const s = await create();
  const fallback = createApp({ ...testDeps({ ...deps, jwtSecret: SECRET }), spendsReadOnly: true });
  const rows = await result<BalanceEntryDto[]>(
    authed(fallback, 'GET', '/accounts/' + a.id + '/balances', undefined, uid),
    200,
  );
  expect(rows[0]).toMatchObject({ origin: 'manual', bySpend: true, spent: '18', spendId: s.id });
  expect(
    (await authed(fallback, 'DELETE', '/balances/' + rows[0]!.id, undefined, uid)).status,
  ).toBe(409);
  const headers = key();
  const body = await quick();
  const path = '/spends/' + s.id;
  const entry = await deps.repos.balances.latest(uid, a.id);
  const split = { entry, spentOn: day, rows: [{ budgetId: crypto.randomUUID(), amount: '1' }] };
  const read = await result<SpendsPage>(authed(fallback, 'GET', '/spends', undefined, uid), 200);
  expect(read.items).toEqual([s]);
  for (const response of [
    authed(fallback, 'POST', '/spends', body, uid, headers),
    authed(fallback, 'POST', '/spends/from-balance', split, uid, key()),
    authed(fallback, 'PATCH', path, { amount: '10', seen: body.seen }, uid, version(s)),
    authed(fallback, 'DELETE', path, { seen: body.seen }, uid, version(s)),
  ])
    expect(await result(response, 503)).toMatchObject({ code: 'spends_read_only' });
  expect(await deps.repos.spends.find(uid, s.id)).toEqual(s);
  expect((await deps.repos.accounts.findById(uid, a.id))?.balance).toBe('1394.9');
  const retry = () => result(api('POST', '/spends', body, headers));
  expect(await retry()).toEqual(await retry());
  expect(await deps.repos.spends.list(uid, { limit: 10 })).toHaveLength(2);
});

it('A1–A3: a distribution is atomic, capped only at submission and replayed once', async () => {
  const p = await fixture();
  const b = await budget(p);
  await p.create({ amount: '282.40', budgetId: b.id, way: 'counted' });
  const entry = await p.balance('1292.90');
  expect(entry.fell).toBe('120');
  const good = { budgetId: b.id, amount: '80' };
  const submit = (rows: object[], headers: Record<string, string>) =>
    p.api('POST', '/spends/from-balance', { entry, spentOn: day, rows }, headers);
  expect((await submit([good], {})).status).toBe(400);
  expect((await submit([good, { ...good, amount: '40.01' }], key())).status).toBe(400);
  expect((await submit([good, { budgetId: crypto.randomUUID(), amount: '1' }], key())).status).toBe(
    404,
  );
  const headers = key();
  const rows = await result<SpendDto[]>(submit([good], headers));
  expect(await result(submit([good], headers))).toEqual(rows);
  const totals = async () =>
    (await result<{ spends: { total: string } }[]>(p.api('GET', '/budgets'), 200))[0]!.spends;
  expect(await totals()).toEqual({ count: 2, total: '362.4' });
  const s = rows[0]!;
  const up = await result<SpendDto>(
    p.api('PATCH', '/spends/' + s.id, { amount: '150' }, version(s)),
    200,
  );
  expect(await totals()).toEqual({ count: 2, total: '432.4' });
  expect((await p.account()).balance).toBe('1292.90');
  expect((await p.api('DELETE', '/spends/' + up.id, {}, version(up))).status).toBe(204);
  expect((await p.account()).balance).toBe('1292.90');
});

it('E1, E2: a changed count or total requires confirmation and detachment keeps the account intact', async () => {
  const p = await fixture();
  const b = await budget(p, 'Dining');
  const path = '/budgets/' + b.id;
  const remove = (count: number, total: string) =>
    p.api('DELETE', path, { spends: { count, total } }, version(b));
  for (let i = 0; i < 5; i++) await p.create({ amount: '30', budgetId: b.id });
  const last = await p.create({ amount: '13.77', budgetId: b.id });
  expect((await p.api('DELETE', path)).status).toBe(409);
  expect((await remove(5, '163.77')).status).toBe(409);
  await deps.repos.userCurrencies.connect(p.uid, 'EUR');
  expect((await p.api('PATCH', path, { currency: 'EUR' })).status).toBe(409);
  const changed = await p.edit(last, { amount: '20.77' });
  expect(await result(remove(6, '163.77'), 409)).toMatchObject({
    code: 'budget_has_spends',
    current: { spends: { count: 6, total: '170.77' } },
  });
  const before = await p.account();
  expect((await remove(6, '170.77')).status).toBe(204);
  expect(await p.account()).toEqual(before);
  const free = (await result<SpendsPage>(p.api('GET', '/spends?budgetId=none'), 200)).items;
  expect(free).toHaveLength(6);
  expect(free.every((s) => s.budgetAmount === null && s.budgetId === null)).toBe(true);
  expect(free.find((s) => s.id === last.id)?.knownAt).toBe(changed.knownAt);
  expect((await p.api('DELETE', '/budgets/' + (await budget(p)).id)).status).toBe(204);
});

it('keeps an account and its currency even without an entry, and the currency typed on a spend', async () => {
  const p = await fixture();
  const empty = await deps.repos.accounts.create(p.uid, usd('Empty'));
  await deps.repos.userCurrencies.connect(p.uid, 'EUR');
  await sql`insert into spends(user_id,account_id,amount,currency,account_amount,way,spent_on)
  values(${p.uid},${empty.id},1,'EUR',2,'counted',${day})`;
  expect(await result(p.api('DELETE', '/accounts/' + empty.id), 409)).toMatchObject({
    code: 'account_has_spends',
  });
  expect((await p.api('PATCH', '/accounts/' + empty.id, { currency: 'EUR' })).status).toBe(409);
  expect(await result(p.api('DELETE', '/me/currencies/EUR'), 409)).toMatchObject({
    usage: { spends: 1 },
  });
});

it('B3–B5: the same-day answer follows the statement, not an inflow on top', async () => {
  for (const way of ['counted', 'debit']) {
    const p = await fixture('100');
    const { budgetId, remaining } = await dining(p);
    await p.balance('100', day + 'T00:00:00.000Z');
    const stated = (await p.account()).stated;
    expect(stated!.at.slice(0, 10)).toBe(day);
    await (
      await income(p)
    )('30');
    expect(await p.account()).toMatchObject({ balance: '130', stated });
    const spend = await p.create({ way, budgetId });
    expect(await remaining()).toBe('118.23');
    expect((await p.account()).balance).toBe(way === 'counted' ? '130' : '112');
    if (way === 'debit') {
      const fixed = await p.edit(spend, { way: 'counted' });
      expect(fixed.knownAt > spend.knownAt).toBe(true);
      expect(await remaining()).toBe('118.23');
      expect((await p.account()).balance).toBe('130');
    }
  }
});

it('B6, B7: check both versions on every operation, and just the statement for queued creates', async () => {
  const p = await fixture();
  const { budgetId, remaining } = await dining(p);
  const original = await p.quick({ budgetId });
  const other = await (await income(p))('30');
  expect(await result(p.api('POST', '/spends', original, key()), 409)).toMatchObject({
    code: 'spend_balance_changed',
    current: { balance: '1442.9' },
  });
  expect((await p.api('DELETE', '/inflows/' + other.id, undefined, version(other))).status).toBe(
    204,
  );
  expect(await remaining()).toBe('136.23');
  const first = await p.create({ budgetId });
  const stale = await p.seen();
  const statement = await p.balance('1364.90');
  expect(statement.fell).toBe('30');
  expect(await remaining()).toBe('118.23');
  const posted = await p.quick();
  expect(
    (await p.api('PATCH', '/balances/' + statement.id, { amount: '1360' }, version(statement)))
      .status,
  ).toBe(200);
  const snapshot = await p.account();
  for (const seen of [
    stale,
    posted.seen,
    { ...(await p.seen()), current: stale.current },
    { ...(await p.seen()), stated: posted.seen.stated },
  ]) {
    for (const method of ['POST', 'PATCH', 'DELETE'] as const) {
      const bad =
        method === 'POST'
          ? p.api(method, '/spends', { ...posted, seen }, key())
          : p.api(
              method,
              '/spends/' + first.id,
              method === 'PATCH' ? { amount: '1', seen } : { seen },
              version(first),
            );
      expect(await result(bad, 409)).toMatchObject({
        code: 'spend_balance_changed',
        current: { balance: '1360' },
      });
    }
  }
  expect((await p.api('POST', '/spends', { ...posted, queued: true }, key())).status).toBe(409);
  expect(await p.account()).toEqual(snapshot);
  expect(await deps.repos.spends.find(p.uid, first.id)).toEqual(first);
});

it('D1, D2: fixes conversions by day and keeps knownAt across notes and budget changes', async () => {
  const p = await fixture('10000', 'RUB');
  const b = await budget(p, 'Food', 'EUR');
  await deps.repos.rates.upsertMany([
    { base: 'EUR', date: day, userId: p.uid, source: 'manual', value: '0.87' },
    { base: 'RUB', date: day, userId: p.uid, source: 'manual', value: '0.01' },
  ]);
  const first = await p.create({ currency: 'EUR', amount: '20', budgetId: b.id });
  expect(first).toMatchObject({ accountAmount: '1740', budgetAmount: '20' });
  expect((await p.account()).balance).toBe('8260');
  const entry = await p.balance('8231.50');
  expect(entry.fell).toBe('28.5');
  const [row] = await result<SpendDto[]>(
    p.api(
      'POST',
      '/spends/from-balance',
      { entry, spentOn: day, rows: [{ budgetId: b.id, amount: '28.50' }] },
      key(),
    ),
  );
  expect(row!.budgetAmount).toBe('0.33');
  await deps.repos.rates.upsertMany([
    { base: 'EUR', date: day, userId: p.uid, source: 'manual', value: '0.91' },
  ]);
  const note = await p.edit(first, { note: 'Test' });
  const detached = await p.edit(note, { budgetId: null });
  expect(detached).toMatchObject({ accountAmount: '1740', knownAt: first.knownAt });
  const corrected = await p.edit(detached, { amount: '21' });
  expect(corrected.accountAmount).toBe('1911');
  expect(corrected.knownAt > first.knownAt).toBe(true);
  expect((await p.account()).balance).toBe('8231.50');
});

it('refuses overdrafts before either write, including a correction, except for credit cards', async () => {
  const p = await fixture('20');
  const spend = await p.create();
  expect((await p.api('POST', '/spends', await p.quick(), key())).status).toBe(400);
  expect(
    (
      await p.api(
        'PATCH',
        '/spends/' + spend.id,
        { seen: await p.seen(), amount: '21' },
        version(spend),
      )
    ).status,
  ).toBe(400);
  expect((await p.account()).balance).toBe('2');
  expect(await deps.repos.spends.list(p.uid, { limit: 10 })).toEqual([spend]);
  await deps.repos.accounts.update(p.uid, p.a.id, { kind: 'card', cardType: 'credit' });
  await p.edit(spend, { amount: '21' });
  expect((await p.account()).balance).toBe('-1');
});

it('a deleted spend blocks undo only until its signed movements have cancelled below the statement', async () => {
  for (const before of [true, false]) {
    const p = await fixture('100');
    const s = await p.create();
    if (before) expect((await p.remove(s)).status).toBe(204);
    const statement = await p.balance('70');
    if (!before) expect((await p.remove(s)).status).toBe(204);
    const undo = await p.api('DELETE', '/balances/' + statement.id, undefined, version(statement));
    expect(undo.status).toBe(before ? 204 : 409);
    expect((await p.account()).balance).toBe(before ? '100' : '70');
  }
});

it('compares a difference of one microsecond in SQL, including the boundary itself', async () => {
  const p = await fixture('100');
  const s = await p.create({ way: 'counted' });
  const top = await p.balance('90');
  await sql`update spends set created_at=b.recorded_at,updated_at=b.created_at
   from balance_entries b where spends.id=${s.id} and b.id=${top.id}`;
  const locked = (await deps.repos.accounts.findById(p.uid, p.a.id))!;
  expect(await deps.repos.spends.charges(p.uid, locked)).toEqual([]);
  expect(await deps.repos.spends.protected(p.uid, p.a.id, top.id)).toBe(false);
  await sql`update spends set created_at=created_at+interval '1 microsecond',
 updated_at=updated_at+interval '1 microsecond' where id=${s.id}`;
  expect(await deps.repos.spends.charges(p.uid, locked)).toMatchObject([{ id: s.id }]);
  expect(await deps.repos.spends.protected(p.uid, p.a.id, top.id)).toBe(true);
});

it.each(['inflows', 'transfers'])(
  'keeps the statement under %s edits, even with late history',
  async (kind) => {
    for (const value of ['82', '100']) {
      const p = await fixture('100');
      const from = await deps.repos.accounts.create(p.uid, usd('Source'), {
        amount: '200',
        recordedAt: '2026-12-26T00:00:00.000Z',
      });
      const last = '2026-12-28T23:59:59.999Z';
      const inflow = kind === 'inflows';
      let row = inflow
        ? await (
            await income(p)
          )('30')
        : await result<{ id: string; version: string }>(
            p.api(
              'POST',
              '/transfers',
              { fromAccountId: from.id, toAccountId: p.a.id, amountSent: '30' },
              key(),
            ),
          );
      await p.balance(value, last);
      const anchor = (await p.account()).stated!;
      expect(anchor.amount).toBe('100');
      expect(anchor.at).toBe(value === '82' ? p.a.balanceRecordedAt : last);
      for (const patch of [
        { note: 'Changed' },
        inflow ? { amount: '35' } : { amountSent: '35' },
        inflow ? { receivedOn: '2026-12-29' } : { occurredAt: '2026-12-29T10:00:00.000Z' },
        inflow ? { receivedOn: '2026-12-28' } : { occurredAt: last },
      ]) {
        row = await result(p.api('PATCH', '/' + kind + '/' + row.id, patch, version(row)), 200);
        expect((await p.account()).stated).toEqual(anchor);
      }
    }
  },
);

it('tells an old client about an unseen spend as a balance, skipping its own key but not another correction', async () => {
  const p = await fixture('100');
  const path = '/accounts/' + p.a.id + '/balances';
  const header = key();
  const s = await result<SpendDto>(p.api('POST', '/spends', await p.quick(), header));
  const written = { ago: 1, over: [{ accountId: p.a.id, entryId: p.a.current!.id }] };
  const other = await result(p.api('POST', path, { amount: '100', written }, key()), 409);
  expect(other).toMatchObject({
    code: 'balance_moved',
    moved: [
      {
        together: '82',
        since: [{ kind: 'balance', amount: '82', bySpend: true, spent: '18', spendId: s.id }],
      },
    ],
  });
  const own = { ...written, after: [header['idempotency-key']] };
  const oldJournal = await result<BalanceEntryDto[]>(p.api('GET', path), 200);
  expect(oldJournal[0]).toMatchObject({
    origin: 'manual',
    bySpend: true,
    spent: '18',
    spendId: s.id,
  });
  expect((await p.account()).balanceDeclaredAt).toBe(p.a.balanceDeclaredAt);
  // Same delta as the initial debit: the key covers only the first entry.
  await p.edit(s, { amount: '36' });
  expect(
    await result(p.api('POST', path, { amount: '100', written: own }, key()), 409),
  ).toMatchObject({
    moved: [{ since: [{ spent: '18', kind: 'balance', amount: '64', edited: true }] }],
  });
  const q = await fixture();
  const h = key();
  await result(q.api('POST', '/spends', await q.quick(), h));
  const record = await result(
    q.api(
      'POST',
      '/accounts/' + q.a.id + '/balances',
      {
        amount: '42',
        written: {
          ago: 1,
          after: [h['idempotency-key']],
          over: [{ accountId: q.a.id, entryId: q.a.current!.id }],
        },
      },
      key(),
    ),
  );
  expect(record).toMatchObject({ origin: 'manual', amount: '42' });
});

it('G3: spending by day or knowledge never changes a closed month', async () => {
  const p = await fixture('1412.90', 'USD', '2027-01-14');
  const closed = await result<{ id: string; takenAt: string }>(
    authed(p.on('2027-01-12'), 'POST', '/snapshots', { month: '2026-12' }, p.uid, key()),
  );
  const s = await p.create({ spentOn: '2027-01-11' });
  expect(await result(p.api('GET', '/spends?from=2027-01-13'), 200)).toEqual({
    items: [],
    next: null,
  });
  expect(
    await result(p.api('GET', '/spends?from=2027-01-13&knownAfter=' + closed.takenAt), 200),
  ).toEqual({ items: [s], next: null });
  const updated = await p.edit(s, { amount: '22' });
  expect(await result(p.api('GET', '/snapshots'), 200)).toEqual([closed]);
  expect((await p.remove(updated)).status).toBe(204);
  expect(await result(p.api('GET', '/snapshots'), 200)).toEqual([closed]);
});

it('a first, unchanged or higher balance has no fall, and an older reply replays without one', async () => {
  const p = await fixture();
  const other = await deps.repos.accounts.create(p.uid, usd('New'));
  const path = '/accounts/' + other.id + '/balances';
  const header = key();
  const post = () => result<BalanceEntryDto>(p.api('POST', path, { amount: '10' }, header));
  const saved = await post();
  expect(saved.fell).toBeNull();
  await sql`update idempotency_keys set response_body=response_body-'fell' where user_id=${p.uid} and key=${header['idempotency-key']}`;
  expect(await post()).toEqual({ ...saved, fell: undefined });
  for (const amount of ['10', '11'])
    expect(await result(p.api('POST', path, { amount }, key()))).toMatchObject({ fell: null });
});

it('refunds the net of all unlinked movements before charging, then does nothing', async () => {
  const p = await fixture('10');
  const s = await p.create({ amount: '8', way: 'counted' });
  await sql`update spends set way='debit' where id=${s.id}`;
  await sql`insert into balance_entries(user_id,account_id,amount,recorded_at,origin,spent)
 values(${p.uid},${p.a.id},1,'2026-12-27','spend',9),
       (${p.uid},${p.a.id},3,'2026-12-28','spend',-2)`;
  const replay = () =>
    deps.uow(async (repos) => {
      const [account] = await repos.accounts.lock(p.uid, [p.a.id]);
      await (await reconcile(repos, p.uid, account!))._unsafeUnwrap()();
    });
  await replay();
  await replay();
  const rows = await deps.repos.balances.listByAccount(p.uid, p.a.id, 10);
  expect(rows.map((r) => r.spent)).toEqual(['8', '-7', '-2', '9', null]);
  expect(rows[1]).toMatchObject({ amount: '10', spendId: null });
  expect(rows[0]).toMatchObject({ amount: '2', spendId: s.id });
});

it('protects the time of a statement even after closing, including the time of its new neighbour', async () => {
  const p = await fixture('1000');
  const first = await p.create({ amount: '100' });
  const held = await p.balance('1000');
  await p.edit(first, { spentOn: '2026-12-25' });
  await result(p.api('POST', '/snapshots', { month: '2026-11' }, key()));
  const neighbour = await deps.repos.balances.insert(p.uid, {
    accountId: p.a.id,
    amount: '1000',
    origin: 'manual',
    note: null,
    transferId: null,
    recordedAt: first.createdAt,
  });
  const path = '/balances/' + held.id;
  expect(
    await result(p.api('PATCH', path, { recordedAt: neighbour.recordedAt }, version(held)), 409),
  ).toMatchObject({ code: 'balance_has_spends' });
  expect(await result(p.api('DELETE', path, undefined, version(held)), 409)).toMatchObject({
    code: 'balance_has_spends',
  });
  expect((await p.account()).balance).toBe('1000');
});

it('accepts a bodyless delete only for a distribution, and requires versions', async () => {
  const p = await fixture();
  const b = await budget(p);
  const entry = await p.balance('100');
  const [s] = await result<SpendDto[]>(
    p.api(
      'POST',
      '/spends/from-balance',
      { entry, spentOn: day, rows: [{ budgetId: b.id, amount: '1' }] },
      key(),
    ),
  );
  const path = '/spends/' + s!.id;
  expect((await p.api('PATCH', path, { amount: '12' })).status).toBe(400);
  expect((await p.api('DELETE', path, {})).status).toBe(400);
  expect((await p.api('DELETE', path, undefined, version(s!))).status).toBe(204);
});

it('does not move a protected manual balance by a microsecond to its neighbour', async () => {
  const p = await fixture('100');
  const at = '2026-12-30T11:00:00.000Z';
  const first = await p.balance('100', at);
  const [held] = await sql<
    { id: string; version: string }[]
  >`update balance_entries set recorded_at=recorded_at+interval '1 microsecond'
  where id=${first.id} returning id,xmin::text as version`;
  if (!held) throw new Error('Statement missing');
  await p.create({ way: 'counted' });
  await p.balance('100', at);
  expect((await p.account()).current?.id).toBe(held.id);
  expect(
    await result(p.api('PATCH', '/balances/' + held.id, { recordedAt: at }, version(held)), 409),
  ).toMatchObject({ code: 'balance_has_spends' });
});

it('pages only the owner’s spends, and requires their latest version to edit or delete', async () => {
  const p = await fixture();
  const other = await fixture();
  const b = await budget(p);
  const a = await p.create({ budgetId: b.id });
  const free = await p.create();
  const latest = await p.create({ budgetId: b.id });
  await other.create();
  const get = (query: string) => result<SpendsPage>(p.api('GET', '/spends?' + query), 200);
  const filter = 'limit=1&budgetId=' + b.id;
  const page = await get(filter);
  expect(page).toEqual({ items: [latest], next: expect.any(String) });
  expect(await get(filter + '&before=' + page.next)).toEqual({ items: [a], next: null });
  expect(await get('budgetId=none')).toEqual({ items: [free], next: null });
  expect((await p.api('GET', '/spends?before=' + latest.id)).status).toBe(400);
  const path = '/spends/' + a.id;
  const changed = await p.edit(a, { note: 'Edited' });
  for (const method of ['PATCH', 'DELETE'] as const) {
    expect(
      (await other.api(method, path, { seen: await other.seen() }, version(changed))).status,
    ).toBe(404);
    expect((await p.api(method, path, { seen: await p.seen() }, version(a))).status).toBe(409);
  }
  expect(await get('')).toEqual({ items: [latest, free, changed], next: null });
});

it('retains the smallest unit when debiting or distributing over twenty significant digits', async () => {
  const p = await fixture('2000.000000000000000001');
  const b = await budget(p);
  await p.create({ amount: '1' });
  expect((await p.account()).balance).toBe('1999.000000000000000001');
  const entry = await p.balance('999');
  expect(entry.fell).toBe('1000.000000000000000001');
  const rows = ['1000', '0.000000000000000002'].map((amount) => ({ amount, budgetId: b.id }));
  expect(
    (await p.api('POST', '/spends/from-balance', { entry, spentOn: day, rows }, key())).status,
  ).toBe(400);
});

it('uses one rate for the entire distribution even if a rate arrives between rows', async () => {
  const p = await fixture('100');
  const food = await budget(p, 'Food', 'EUR');
  const taxi = await budget(p, 'Taxi', 'EUR');
  const entry = await p.balance('80');
  const rate = (value: string) =>
    deps.repos.rates.upsertMany([
      { base: 'EUR', date: day, userId: p.uid, source: 'manual', value },
    ]);
  await rate('2');
  const read = PgRateRepository.prototype.latestOnOrBefore;
  const spy = vi
    .spyOn(PgRateRepository.prototype, 'latestOnOrBefore')
    .mockImplementationOnce(async function (this: PgRateRepository, date, user) {
      const rates = await read.call(this, date, user);
      await rate('1');
      return rates;
    });
  try {
    const rows = [food, taxi].map((b) => ({ budgetId: b.id, amount: '10' }));
    const saved = await result<SpendDto[]>(
      p.api('POST', '/spends/from-balance', { entry, spentOn: day, rows }, key()),
    );
    expect(saved.map((s) => s.budgetAmount)).toEqual(['5', '5']);
  } finally {
    spy.mockRestore();
  }
});

it('continues past a deleted cursor after inserting above and below the boundary', async () => {
  const p = await fixture();
  const early = await p.create({ spentOn: '2026-12-27' });
  const sameDay = await p.create();
  const boundary = await p.create();
  const page = (before = '') =>
    result<SpendsPage>(p.api('GET', '/spends?limit=1' + (before ? '&before=' + before : '')), 200);
  const first = await page();
  expect(first).toEqual({ items: [boundary], next: expect.any(String) });
  expect((await p.remove(boundary)).status).toBe(204);
  await p.create();
  const below = await p.create({ spentOn: '2026-12-29' });
  const second = await page(first.next!);
  expect(second).toEqual({ items: [sameDay], next: expect.any(String) });
  const third = await page(second.next!);
  expect(third).toEqual({ items: [below], next: expect.any(String) });
  expect(await page(third.next!)).toEqual({ items: [early], next: null });
});

it('hasSpends follows all ways and disappears with the last spend on this account', async () => {
  const p = await fixture();
  const hint = async () => (await p.account()).hasSpends;
  expect(await hint()).toBe(false);
  for (const way of ['counted', 'debit']) {
    const row = await p.create({ way });
    expect(await hint()).toBe(true);
    expect((await p.remove(row)).status).toBe(204);
    expect(await hint()).toBe(false);
  }
  const b = await budget(p);
  const entry = await p.balance('900');
  const [row] = await result<SpendDto[]>(
    p.api(
      'POST',
      '/spends/from-balance',
      { entry, spentOn: day, rows: [{ budgetId: b.id, amount: '1' }] },
      key(),
    ),
  );
  expect(await hint()).toBe(true);
  expect((await p.remove(row!)).status).toBe(204);
  expect(await hint()).toBe(false);
});
