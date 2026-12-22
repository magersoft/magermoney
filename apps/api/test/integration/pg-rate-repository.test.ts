import { afterAll, describe, expect, it, beforeEach } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { createDb } from '../../src/shared/db/client.js';
import { PgRateRepository } from '../../src/modules/rates/infrastructure/pg-rate-repository.js';

async function newUser(): Promise<string> {
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data, error } = await admin.auth.admin.createUser({
    email: `rate-${Date.now()}-${Math.random()}@test.local`,
    email_confirm: true,
  });
  if (error) throw error;
  return data.user!.id;
}

describe('PgRateRepository', () => {
  const sql = createDb(process.env.DATABASE_URL!);
  const repo = new PgRateRepository(sql);
  const anyUuid = '00000000-0000-0000-0000-000000000000';
  let userId: string;

  beforeEach(async () => {
    userId = await newUser();
  });

  it('upserts api rows and returns the newest on or before a date', async () => {
    await repo.upsertMany([
      { base: 'EUR', value: '1.10', date: '2026-09-09', source: 'api', userId: null },
      { base: 'EUR', value: '1.16', date: '2026-09-10', source: 'api', userId: null },
    ]);
    const rows = await repo.latestOnOrBefore('2026-09-10', anyUuid);
    const eur = rows.filter((r) => r.base === 'EUR').sort((a, b) => (a.date < b.date ? 1 : -1))[0];
    expect(eur).toMatchObject({ value: '1.16', date: '2026-09-10' });
  });

  it('updates the value on conflict instead of duplicating', async () => {
    await repo.upsertMany([
      { base: 'EUR', value: '1.20', date: '2026-09-10', source: 'api', userId: null },
    ]);
    const rows = await repo.latestOnOrBefore('2026-09-10', anyUuid);
    const eurRows = rows.filter(
      (r) => r.base === 'EUR' && r.date === '2026-09-10' && r.source === 'api',
    );
    expect(eurRows).toHaveLength(1);
    expect(eurRows[0]?.value).toBe('1.20');
  });

  it('deletes a manual override by user, base and date', async () => {
    await repo.upsertMany([
      { base: 'RUB', value: '0.01', date: '2026-01-01', source: 'manual', userId },
    ]);
    expect(await repo.deleteManual(userId, 'RUB', '2026-01-01')).toBe(true);
    expect(await repo.deleteManual(userId, 'RUB', '2026-01-01')).toBe(false);
  });
});

/*
 * Manual rows of two throwaway people, on days nobody else reads: api rows
 * are shared, and a stray one would become somebody's rate on a shared
 * database.
 */
describe('PgRateRepository.history', () => {
  const repo = new PgRateRepository(createDb(process.env.DATABASE_URL!));
  const admin = () =>
    createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const made: string[] = [];
  const person = async () => {
    const { data, error } = await admin().auth.admin.createUser({
      email: `t097-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`,
      email_confirm: true,
    });
    if (error) throw error;
    made.push(data.user!.id);
    return data.user!.id;
  };
  afterAll(async () => {
    for (const id of made) {
      const { error } = await admin().auth.admin.deleteUser(id);
      if (error) throw error;
    }
  });

  it('returns the span and the newest row before it per base and source, own rows only', async () => {
    const me = await person();
    const stranger = await person();
    await repo.upsertMany([
      { base: 'EUR', value: '1.01', date: '1990-01-28', source: 'manual', userId: me },
      { base: 'EUR', value: '1.02', date: '1990-01-30', source: 'manual', userId: me },
      { base: 'EUR', value: '1.03', date: '1990-02-01', source: 'manual', userId: me },
      { base: 'EUR', value: '1.04', date: '1990-02-02', source: 'manual', userId: me },
      { base: 'EUR', value: '1.05', date: '1990-02-03', source: 'manual', userId: me },
      { base: 'RUB', value: '0.02', date: '1990-01-15', source: 'manual', userId: me },
      { base: 'EUR', value: '9.99', date: '1990-01-31', source: 'manual', userId: stranger },
      { base: 'KZT', value: '0.01', date: '1990-02-01', source: 'manual', userId: stranger },
    ]);
    const rows = await repo.history('1990-02-01', '1990-02-02', me);
    const mine = rows
      .filter((r) => r.source === 'manual')
      .map((r) => `${r.base} ${r.date} ${r.value} ${r.userId === me}`)
      .sort();
    expect(mine).toEqual([
      'EUR 1990-01-30 1.02 true',
      'EUR 1990-02-01 1.03 true',
      'EUR 1990-02-02 1.04 true',
      'RUB 1990-01-15 0.02 true',
    ]);
    // Nothing of the stranger's, on any day; shared api rows may come back and are not ours to assert on.
    expect(rows.some((r) => r.userId === stranger)).toBe(false);
    expect(rows.every((r) => r.date <= '1990-02-02')).toBe(true);
  });
});
