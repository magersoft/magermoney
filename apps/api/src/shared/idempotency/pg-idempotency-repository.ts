import type { IsoDate } from '@magermoney/domain';
import type { Sql } from '../db/client.js';
import type { IdempotencyRepository, StoredResponse } from './idempotency-repository.js';

interface Raw {
  fingerprint: string;
  responseStatus: number | null;
  responseBody: unknown;
}

export class PgIdempotencyRepository implements IdempotencyRepository {
  constructor(private readonly sql: Sql) {}

  async purge(userId: string, before: IsoDate) {
    await this.sql`
      delete from idempotency_keys
      where user_id = ${userId} and created_at < (${before}::date)::timestamp at time zone 'UTC'`;
  }
  async claim(userId: string, key: string, fingerprint: string, at: string) {
    // A key another transaction has inserted but not committed blocks this
    // insert until that transaction ends: the repeat then sees the finished
    // answer (or, if the first request gave the key back, takes it itself).
    const rows = await this.sql`
      insert into idempotency_keys (user_id, key, fingerprint, created_at)
      values (${userId}, ${key}, ${fingerprint}, ${at})
      on conflict (user_id, key) do nothing
      returning key`;
    return rows.length === 1;
  }
  async find(userId: string, key: string) {
    const [row] = await this.sql<Raw[]>`
      select fingerprint, response_status, response_body from idempotency_keys
      where user_id = ${userId} and key = ${key}`;
    if (!row) return null;
    return {
      fingerprint: row.fingerprint,
      response:
        row.responseStatus === null ? null : { status: row.responseStatus, body: row.responseBody },
    };
  }
  async complete(userId: string, key: string, response: StoredResponse) {
    await this.sql`
      update idempotency_keys
      set response_status = ${response.status},
          response_body = ${this.sql.json(response.body as Parameters<Sql['json']>[0])}
      where user_id = ${userId} and key = ${key}`;
  }
  async release(userId: string, key: string) {
    await this.sql`delete from idempotency_keys where user_id = ${userId} and key = ${key}`;
  }
}
