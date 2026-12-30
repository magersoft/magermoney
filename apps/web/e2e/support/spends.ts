import type { AccountDto, SpendDto } from '@magermoney/contracts';
import { expect, type Person } from '../fixtures/local';
import { client } from './demo-user';

export const inDays = (days: number) => {
  const at = new Date();
  at.setDate(at.getDate() + days);
  at.setHours(12, 0, 0, 0);
  return at;
};
export const dayOf = (at: Date) => {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
};
const monthBefore = (at: Date) => dayOf(new Date(at.getFullYear(), at.getMonth() - 1, 1));

/** The month before `at` closed then, with what the Accounts held. */
export async function closedAt(
  person: Person,
  at: Date,
  balances: { account: string; amount: string; currency: string }[],
  over: object = {},
) {
  const admin = client('E2E_SUPABASE_SERVICE_ROLE_KEY');
  const id = crypto.randomUUID();
  const insert = async (table: string, row: object) => {
    const { error } = await admin.from(table).insert({ ...row, user_id: person.id });
    if (error) throw new Error('Could not seed ' + table);
  };
  await insert('snapshots', {
    id,
    month: monthBefore(at),
    kind: 'closed',
    taken_on: dayOf(at),
    created_at: at.toISOString(),
    ...over,
  });
  for (const { account, ...held } of balances)
    await insert('snapshot_balances', { snapshot_id: id, account_id: account, ...held });
  return id;
}

/** Spends of one Account as another phone of the person would write them, on the real API. */
export function otherPhone(person: Person, api: string, account: string) {
  const send = async <T>(method: string, path: string, body: object, headers: object = {}) => {
    const res = await fetch(api + path, {
      method,
      headers: {
        authorization: `Bearer ${(await person.session()).access_token}`,
        'content-type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(body),
    });
    expect(res.ok, `${method} ${path}: ${res.status}`).toBe(true);
    return (await res.json()) as T;
  };
  const seen = async () => {
    const accounts = (await (await person.api('GET', '/accounts')).json()) as AccountDto[];
    const { balance, current, stated } = accounts.find((a) => a.id === account)!;
    const ref = (entry: typeof current) => entry && { id: entry.id, version: entry.version };
    return { balance, seen: { current: ref(current), stated: ref(stated) } };
  };
  return {
    spend: async (amount: string, over: object = {}) =>
      send<SpendDto>(
        'POST',
        '/spends',
        {
          way: 'debit',
          accountId: account,
          amount,
          currency: 'USD',
          spentOn: dayOf(new Date()),
          seen: (await seen()).seen,
          ...over,
        },
        { 'idempotency-key': crypto.randomUUID() },
      ),
    correct: async ({ id, version }: SpendDto, over: object) =>
      send<SpendDto>(
        'PATCH',
        `/spends/${id}`,
        { ...over, seen: (await seen()).seen },
        { 'record-version': version },
      ),
    write: async (amount: string, recordedAt?: Date) =>
      (
        await person.api('POST', `/accounts/${account}/balances`, {
          amount,
          ...(recordedAt && { recordedAt: recordedAt.toISOString() }),
        })
      ).json() as Promise<{ id: string; version: string }>,
    fromBalance: (entry: { id: string; version: string }, spentOn: string, rows: object[]) =>
      send(
        'POST',
        '/spends/from-balance',
        { entry, spentOn, rows },
        {
          'idempotency-key': crypto.randomUUID(),
        },
      ),
    balance: async () => Number((await seen()).balance),
  };
}
