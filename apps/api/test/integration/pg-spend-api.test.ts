import { expect, it } from 'vitest';
import { type AccountDto, type BalanceEntryDto, type SpendDto } from '@magermoney/contracts';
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
