import { expect } from 'vitest';
import { type AccountDto, type BalanceEntryDto, type SpendDto } from '@magermoney/contracts';
import { FixedClock } from '@magermoney/domain';
import { createApp } from '../../src/app.js';
import { testDeps } from '../helpers/deps.js';
import { authed, SECRET } from '../helpers/http.js';
import { deps, newDbUser, usd } from './helpers.js';

export const day = '2026-12-30';
export const key = () => ({ 'idempotency-key': crypto.randomUUID() });
export const version = (row: { version?: string | undefined }) => ({
  'record-version': row.version!,
});
export async function result<T>(r: Promise<Response>, status = 201): Promise<T> {
  const res = await r;
  expect(res.status).toBe(status);
  return res.json() as Promise<T>;
}
export async function fixture(amount = '1412.90', currency = 'USD', today = day) {
  const on = (date: string) =>
    createApp(
      testDeps({
        ...deps,
        clock: new FixedClock(new Date(date + 'T12:00:00.000Z')),
        jwtSecret: SECRET,
      }),
    );
  const app = on(today);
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
  return { uid, a, api, on, account, seen, balance, quick, create, edit, remove };
}

type Person = Awaited<ReturnType<typeof fixture>>;
export async function budget(
  p: Person,
  name = 'Food',
  currency = p.a.currency,
  monthlyLimit = '500',
) {
  await deps.repos.userCurrencies.connect(p.uid, currency);
  return deps.repos.budgets.insert(p.uid, {
    currency,
    monthlyLimit,
    activeFrom: '2026-01-01',
    activeTo: null,
    name,
    icon: null,
  });
}
export async function income(p: Person) {
  const source = await result<{ id: string }>(
    p.api(
      'POST',
      '/income-sources',
      { name: 'Source', grossAmount: '1000', currency: p.a.currency, activeFrom: '2026-01-01' },
      key(),
    ),
  );
  return (amount: string, receivedOn = day) =>
    result<{ id: string; version: string }>(
      p.api(
        'POST',
        '/inflows',
        { incomeSourceId: source.id, amount, receivedOn, accountId: p.a.id },
        key(),
      ),
    );
}
