import { CurrencyRegistry, SystemClock } from '@magermoney/domain';
import { createClient } from '@supabase/supabase-js';
import type { TransactionSql } from 'postgres';
import { createDb } from '../../src/shared/db/client.js';
import { pgRepos, pgUnitOfWork } from '../../src/shared/db/pg-unit-of-work.js';

export const sql = createDb(process.env.DATABASE_URL!);
/** The dependency bag every phase 2–3 use case accepts. */
export const deps = {
  uow: pgUnitOfWork(sql),
  repos: pgRepos(sql),
  registry: CurrencyRegistry.sample(),
  clock: new SystemClock(),
};

export async function newUser(prefix = 'p3'): Promise<string> {
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data, error } = await admin.auth.admin.createUser({
    email: `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`,
    email_confirm: true,
  });
  if (error) throw error;
  return data.user!.id;
}

export const usd = (name: string) => ({
  name,
  bank: 'B',
  country: 'US',
  currency: 'USD',
  kind: 'bank_account' as const,
  cardType: null,
  isSpending: false,
  isPinned: false,
  cardLast4: null,
  cardNetwork: null,
  cardTier: null,
  cardExpires: null,
  colorway: null,
  note: null,
  sortOrder: 0,
});

export const salary = {
  name: 'Salary',
  grossAmount: '1000',
  currency: 'USD',
  taxRate: '0',
  commissionRate: '0',
  payDays: [10, 25],
  isPrimary: false,
  activeFrom: '2026-01-01',
};

/**
 * A person created straight in `auth.users` of the database `DATABASE_URL`
 * names; the profile follows from the trigger. Unlike `newUser`, it needs no
 * auth server, so it works on a private copy of the schema that the local
 * Supabase stack does not serve.
 */
export async function newDbUser(prefix = 'db'): Promise<string> {
  const email = `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`;
  const [row] = await sql<{ id: string }[]>`
    insert into auth.users (id, email, aud, role)
    values (gen_random_uuid(), ${email}, 'authenticated', 'authenticated')
    returning id`;
  return row!.id;
}

/** A transaction on `sql`, with the numeric parser `createDb` installs. */
type Tx = TransactionSql<{ numeric: string }>;

/** Runs `fn` as the signed-in person `userId`: role `authenticated` with their `auth.uid()`, so RLS applies. */
export const asUser = <T>(userId: string, fn: (tx: Tx) => Promise<T>) =>
  sql.begin(async (tx) => {
    await tx`set local role authenticated`;
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: 'authenticated' })}, true)`;
    return fn(tx);
  }) as Promise<T>;
