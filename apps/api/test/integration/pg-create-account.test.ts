import { describe, expect, it } from 'vitest';
import type { CreateAccountInput } from '@magermoney/contracts';
import { createAccount } from '../../src/modules/accounts/application/create-account.js';
import { fingerprint, once } from '../../src/shared/idempotency/once.js';
import { deps, newUser, sql } from './helpers.js';

const withOpening = (amount: string): CreateAccountInput => ({
  name: 'Savings',
  bank: 'B',
  country: 'US',
  currency: 'USD',
  kind: 'bank_account',
  isSpending: false,
  openingBalance: { amount, recordedAt: '2026-09-01T00:00:00.000Z' },
});

/*
 * Postgres refuses this as a numeric. The account's own insert has no amount
 * and goes through; the opening balance's insert, the second statement, fails.
 * The route's schema would refuse it before any write, so these tests call the
 * use case the way the route does, below the schema.
 */
const UNWRITABLE = 'not-a-number';
const INVALID_NUMERIC = { code: '22P02' };

const rows = async (table: 'accounts' | 'balance_entries' | 'idempotency_keys', uid: string) =>
  Number(
    (
      await sql<
        { n: string }[]
      >`select count(*)::text as n from ${sql(table)} where user_id = ${uid}`
    )[0]!.n,
  );

describe('creating an account with an opening balance', () => {
  it('writes the account and its opening balance', async () => {
    const uid = await newUser('task068');

    const created = (await createAccount(deps)(uid, withOpening('250.75')))._unsafeUnwrap();

    expect(created.balance).toBe('250.75');
    expect(await rows('accounts', uid)).toBe(1);
    expect(await rows('balance_entries', uid)).toBe(1);
  });

  it('without an Idempotency-Key, leaves no account behind when the opening balance fails', async () => {
    const uid = await newUser('task068');

    await expect(createAccount(deps)(uid, withOpening(UNWRITABLE))).rejects.toMatchObject(
      INVALID_NUMERIC,
    );

    expect(await rows('accounts', uid)).toBe(0);
    expect(await rows('balance_entries', uid)).toBe(0);
  });

  it('with an Idempotency-Key, leaves neither an account nor the key when the opening balance fails', async () => {
    const uid = await newUser('task068');
    const body = withOpening(UNWRITABLE);
    const req = {
      userId: uid,
      key: crypto.randomUUID(),
      fingerprint: fingerprint('POST', '/accounts', body),
    };

    // What the route runs when the header is there.
    await expect(
      once(deps, req, 201, (tx) => createAccount({ ...deps, ...tx })(uid, body)),
    ).rejects.toMatchObject(INVALID_NUMERIC);

    expect(await rows('accounts', uid)).toBe(0);
    expect(await rows('idempotency_keys', uid)).toBe(0);
  });
});
