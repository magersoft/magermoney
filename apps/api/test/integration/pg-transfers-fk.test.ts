import { describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { createTransfer } from '../../src/modules/transfers/application/create-transfer.js';
import { deps, newUser, sql, usd } from './helpers.js';

const admin = () => createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

/** A user with two accounts and one transfer between them, written through the use case. */
async function userWithTransfer() {
  const uid = await newUser('task041');
  const from = await deps.repos.accounts.create(uid, usd('from'), {
    amount: '100',
    recordedAt: '2026-09-01T00:00:00.000Z',
  });
  const to = await deps.repos.accounts.create(uid, usd('to'));
  const transfer = await createTransfer(deps)(uid, {
    fromAccountId: from.id,
    toAccountId: to.id,
    amountSent: '10',
  });
  if (transfer.isErr()) throw transfer.error;
  return { uid, from: from.id, to: to.id, transferId: transfer.value.id };
}

const count = async (table: string, uid: string) => {
  const [row] = await sql<{ n: number }[]>`
    select count(*)::int as n from ${sql(table)} where user_id = ${uid}`;
  return row!.n;
};

describe('transfers foreign keys on accounts', () => {
  it.each(['transfers_from_account_id_fkey', 'transfers_to_account_id_fkey'])(
    '%s refuses a delete the same way as the phase 3 keys (on delete no action)',
    async (name) => {
      const [row] = await sql<{ action: string }[]>`
        select confdeltype as action from pg_constraint
        where conrelid = 'public.transfers'::regclass and conname = ${name}`;
      expect(row?.action).toBe('a');
    },
  );

  it('deleting the user removes accounts, transfers and their balance entries in one go', async () => {
    const { uid } = await userWithTransfer();
    expect(await count('transfers', uid)).toBe(1);
    expect(await count('balance_entries', uid)).toBeGreaterThan(1);

    const { error } = await admin().auth.admin.deleteUser(uid);

    expect(error).toBeNull();
    for (const table of ['profiles', 'accounts', 'transfers', 'balance_entries']) {
      const [row] = await sql<{ n: number }[]>`
        select count(*)::int as n from ${sql(table)}
        where ${sql(table === 'profiles' ? 'id' : 'user_id')} = ${uid}`;
      expect({ table, rows: row!.n }).toEqual({ table, rows: 0 });
    }
  });

  it.each(['from', 'to'] as const)(
    'refuses deleting the %s account while a transfer references it',
    async (side) => {
      const fixture = await userWithTransfer();
      const accountId = fixture[side];

      await expect(sql`delete from accounts where id = ${accountId}`).rejects.toMatchObject({
        code: '23503',
      });

      // Positive control: once the transfer is gone, the same delete goes through.
      await sql`delete from transfers where id = ${fixture.transferId}`;
      const res = await sql`delete from accounts where id = ${accountId}`;
      expect(res.count).toBe(1);
    },
  );
});
