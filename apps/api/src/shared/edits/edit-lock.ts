import type { Sql } from '../db/client.js';

/** Lets one edit of a record at a time compare the version and write. */
export interface EditLock {
  /** Holds the person's record until the unit of work ends. Taken before any other lock. */
  hold(userId: string, record: string): Promise<void>;
}

export class PgEditLock implements EditLock {
  constructor(private readonly sql: Sql) {}
  async hold(userId: string, record: string) {
    await this
      .sql`select pg_advisory_xact_lock(hashtextextended(${`edit:${userId}:${record}`}, 0))`;
  }
}

/** One process, one thread: nothing to serialise. */
export class MemoryEditLock implements EditLock {
  async hold() {}
}
