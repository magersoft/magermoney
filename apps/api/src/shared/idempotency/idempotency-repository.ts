import type { IsoDate } from '@magermoney/domain';

/** What a create answered, kept so a repeat can be answered the same way. */
export interface StoredResponse {
  status: number;
  body: unknown;
}

export interface IdempotencyRecord {
  fingerprint: string;
  /** Null while the request that claimed the key has not finished. */
  response: StoredResponse | null;
}

/**
 * The keys a person's creates were sent with, scoped to that person: one
 * person's key never answers, or refuses, another person's request. Every
 * method is meant to run inside the unit of work that does the write itself.
 */
export interface IdempotencyRepository {
  /** Forgets this person's keys created before the start of `before` (UTC). */
  purge(userId: string, before: IsoDate): Promise<void>;
  /**
   * Takes the key for this request. False when the key is already taken. In
   * Postgres a request whose key is held by an unfinished transaction waits
   * here for that transaction to end.
   */
  claim(userId: string, key: string, fingerprint: string, at: string): Promise<boolean>;
  find(userId: string, key: string): Promise<IdempotencyRecord | null>;
  /** Stores the answer of the request that claimed the key. */
  complete(userId: string, key: string, response: StoredResponse): Promise<void>;
  /** Gives the key back: the request wrote nothing, so a repeat must run again. */
  release(userId: string, key: string): Promise<void>;
}
