import type { IsoDate } from '@magermoney/domain';
import type {
  IdempotencyRecord,
  IdempotencyRepository,
  StoredResponse,
} from './idempotency-repository.js';

interface Row extends IdempotencyRecord {
  userId: string;
  createdAt: string;
}

export class MemoryIdempotencyRepository implements IdempotencyRepository {
  private readonly rows = new Map<string, Row>();

  private static id = (userId: string, key: string) => `${userId}:${key}`;

  async purge(userId: string, before: IsoDate) {
    for (const [id, row] of this.rows)
      // An ISO timestamp sorts after the date it falls on, so this is "created before that day began".
      if (row.userId === userId && row.createdAt < before) this.rows.delete(id);
  }
  async claim(userId: string, key: string, fingerprint: string, at: string) {
    const id = MemoryIdempotencyRepository.id(userId, key);
    if (this.rows.has(id)) return false;
    this.rows.set(id, { userId, fingerprint, response: null, createdAt: at });
    return true;
  }
  async find(userId: string, key: string) {
    const row = this.rows.get(MemoryIdempotencyRepository.id(userId, key));
    return row ? { fingerprint: row.fingerprint, response: row.response } : null;
  }
  async complete(userId: string, key: string, response: StoredResponse) {
    const row = this.rows.get(MemoryIdempotencyRepository.id(userId, key));
    // Stored as JSON, exactly as Postgres keeps it: a later change to the DTO object cannot leak into the replay.
    if (row)
      row.response = { status: response.status, body: JSON.parse(JSON.stringify(response.body)) };
  }
  async release(userId: string, key: string) {
    this.rows.delete(MemoryIdempotencyRepository.id(userId, key));
  }
}
