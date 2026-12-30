import { expect, it } from 'vitest';
import { type AccountDto, type BalanceEntryDto, type SpendDto } from '@magermoney/contracts';
import { reconcile } from '../../src/modules/spends/application/reconcile.js';
import { createApp } from '../../src/app.js';
import { testDeps } from '../helpers/deps.js';
import { authed, SECRET } from '../helpers/http.js';
import { deps, newDbUser, sql, usd } from './helpers.js';

const app = createApp(testDeps({ ...deps, jwtSecret: SECRET }));
const day = '2026-12-30';
const key = () => ({ 'idempotency-key': crypto.randomUUID() });
const version = (row: { version?: string | undefined }) => ({ 'record-version': row.version! });
async function result<T>(r: Promise<Response>, status = 201): Promise<T> {
  const res = await r;
  expect(res.status).toBe(status);
  return res.json() as Promise<T>;
}
async function fixture(amount = '1412.90', currency = 'USD') {
  const uid = await newDbUser('spend');
  await deps.repos.userCurrencies.connect(uid, currency);
  const a = await deps.repos.accounts.create(
    uid,
    { ...usd('Card'), currency, isSpending: true },
    { amount, recordedAt: '2026-12-26T00:00:00.000Z' },
  );
  const api = (
    method: Parameters<typeof authed>[1],
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
  ) => authed(app, method, path, body, uid, headers);
  const account = async () =>
    (await result<AccountDto[]>(api('GET', '/accounts'), 200)).find((x) => x.id === a.id)!;
  const seen = async () => {
    const { current, stated } = await account();
    return { current, stated };
  };
  const balance = (value: string, recordedAt?: string) =>
    result<BalanceEntryDto>(
      api('POST', `/accounts/${a.id}/balances`, { amount: value, recordedAt }, key()),
    );
  const quick = async (patch: object = {}) => ({
    accountId: a.id,
    amount: '18',
    currency,
    spentOn: day,
    way: 'debit',
    seen: await seen(),
    ...patch,
  });
  const create = async (patch: object = {}) =>
    result<SpendDto>(api('POST', '/spends', await quick(patch), key()));
  const edit = async (row: SpendDto, patch: object) =>
    result<SpendDto>(
      api('PATCH', '/spends/' + row.id, { seen: await seen(), ...patch }, version(row)),
      200,
    );
  const remove = async (row: SpendDto) =>
    api('DELETE', '/spends/' + row.id, { seen: await seen() }, version(row));
  return { uid, a, api, account, seen, balance, quick, create, edit, remove };
}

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
it('B1, C1, C2: adjusts only the missing movement and refunds it once', async () => {
  const { account, create, edit, remove, uid, a } = await fixture();
  const first = await create();
  expect((await account()).balance).toBe('1394.9');
  await create({ amount: '30' });
  expect((await account()).balance).toBe('1364.9');
  const changed = await edit(first, { amount: '25' });
  expect((await account()).balance).toBe('1357.9');
  expect((await remove(changed)).status).toBe(204);
  expect((await account()).balance).toBe('1382.9');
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
  const { api, account, create, balance, edit } = await fixture();
  const first = await create();
  const undo = await balance('1300');
  expect((await api('DELETE', '/balances/' + undo.id, undefined, version(undo))).status).toBe(204);
  expect((await account()).balance).toBe('1394.9');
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
});

it('B2: counted, idempotency, stale seen and the queued exception', async () => {
  const { account, api, quick, create } = await fixture();
  const original = await quick({ way: 'counted', spentOn: '2026-12-25' });
  const headers = key();
  const post = (body: object, h: Record<string, string>) => api('POST', '/spends', body, h);
  expect((await post(original, {})).status).toBe(400);
  const saved = await result<SpendDto>(post(original, headers));
  expect((await account()).balance).toBe('1412.90');
  await create();
  expect(await result(post(original, headers))).toEqual(saved);
  expect((await post({ ...original, seen: (await quick()).seen }, headers)).status).toBe(422);
  expect((await post(original, key())).status).toBe(409);
  expect((await post({ ...original, queued: true }, key())).status).toBe(201);
});

it('a fallback deployment reads the journal and protects it with spend writes off', async () => {
  const { uid, a, create, quick } = await fixture();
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
  expect((await authed(fallback, 'POST', '/spends', await quick(), uid, key())).status).toBe(404);
  expect((await authed(fallback, 'DELETE', '/spends/' + s.id, {}, uid, version(s))).status).toBe(
    404,
  );
  expect((await deps.repos.accounts.findById(uid, a.id))?.balance).toBe('1394.9');
});

type Person = Awaited<ReturnType<typeof fixture>>;
async function budget(p: Person, name = 'Food', currency = p.a.currency) {
  await deps.repos.userCurrencies.connect(p.uid, currency);
  return deps.repos.budgets.insert(p.uid, {
    currency,
    monthlyLimit: '500',
    activeFrom: '2026-01-01',
    activeTo: null,
    name,
    icon: null,
  });
}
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
  const free = await result<SpendDto[]>(p.api('GET', '/spends?budgetId=none'), 200);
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
