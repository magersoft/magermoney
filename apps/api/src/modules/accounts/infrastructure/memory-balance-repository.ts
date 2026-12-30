import { Addend } from '../../../shared/addend.js';
import { randomUUID } from 'node:crypto';
import { nextInstant, nextVersion } from '../../../shared/edits/memory-version.js';
import {
  newestFirst,
  parseCursor,
  type BalanceEntryPatch,
  type BalanceEntryRow,
  type BalanceRepository,
  type NewBalanceEntry,
} from '../application/balance-repository.js';

export class MemoryBalanceRepository implements BalanceRepository {
  constructor(public rows: BalanceEntryRow[] = []) {}
  private mine(userId: string) {
    return this.rows.filter((r) => r.userId === userId);
  }
  async listByAccount(userId: string, accountId: string, limit: number, before?: string) {
    let rows = this.mine(userId)
      .filter((r) => r.accountId === accountId)
      .sort(newestFirst);
    if (before) {
      const c = parseCursor(before);
      const idx = rows.findIndex((r) => r.recordedAt === c.recordedAt && r.id === c.id);
      rows = idx >= 0 ? rows.slice(idx + 1) : rows.filter((r) => r.recordedAt < c.recordedAt);
    }
    return rows.slice(0, limit);
  }
  async latest(userId: string, accountId: string) {
    return (await this.listByAccount(userId, accountId, 1))[0] ?? null;
  }
  movement: (row: BalanceEntryRow) => string = () => '0';
  stated(rows: BalanceEntryRow[]) {
    let expected = new Addend(rows[0]?.amount ?? '0');
    let oldest: string | undefined;
    for (const row of rows) {
      if (row.origin === 'manual') {
        if (expected.eq(row.amount) && (!oldest || row.createdAt <= oldest))
          return { id: row.id, version: row.version!, amount: row.amount, at: row.recordedAt };
      } else if (row.origin === 'spend') {
        if (!oldest || row.createdAt < oldest) oldest = row.createdAt;
        expected = expected.plus(row.spent!);
      } else expected = expected.minus(this.movement(row));
    }
    return null;
  }
  /** The newest entry the owner wrote themselves; the pg repository joins it in its account query. */
  async latestDeclared(userId: string, accountId: string) {
    const rows = await this.listByAccount(userId, accountId, Number.MAX_SAFE_INTEGER);
    return rows.find((r) => r.origin === 'manual') ?? null;
  }
  /** The first one, by when it was written; joined in the same place. */
  firstDeclared(userId: string, accountId: string) {
    const [first] = this.mine(userId)
      .filter((r) => r.accountId === accountId && r.origin === 'manual')
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return first ? { amount: first.amount, createdAt: first.createdAt } : null;
  }
  async findById(userId: string, id: string) {
    return this.mine(userId).find((r) => r.id === id) ?? null;
  }
  async firstSpendEntry(userId: string, spendId: string) {
    return (
      this.mine(userId)
        .filter((r) => r.spendId === spendId)
        .sort(newestFirst)
        .at(-1)?.id ?? null
    );
  }
  async findByTransfer(userId: string, transferId: string) {
    return this.mine(userId).filter((r) => r.transferId === transferId);
  }
  async findByInflow(userId: string, inflowId: string) {
    return this.mine(userId).find((r) => r.inflowId === inflowId) ?? null;
  }
  async insert(userId: string, data: NewBalanceEntry) {
    const row: BalanceEntryRow = {
      ...data,
      inflowId: data.inflowId ?? null,
      id: randomUUID(),
      version: nextVersion(),
      userId,
      createdAt: nextInstant(),
    };
    if (row.origin === 'spend' && row.createdAt > row.recordedAt) row.recordedAt = row.createdAt;
    this.rows.push(this.afterItsMoment(row));
    return row;
  }
  /** As in pg: written after every other entry of the same moment. */
  private afterItsMoment(row: BalanceEntryRow) {
    const last = this.rows
      .filter((r) => r !== row && r.accountId === row.accountId && r.recordedAt === row.recordedAt)
      .reduce((max, r) => (r.createdAt > max ? r.createdAt : max), '');
    if (last >= row.createdAt) row.createdAt = new Date(Date.parse(last) + 1).toISOString();
    return row;
  }
  async update(userId: string, id: string, patch: BalanceEntryPatch) {
    const row = await this.findById(userId, id);
    if (!row) return null;
    Object.assign(row, patch, { version: nextVersion() });
    return patch.recordedAt === undefined ? row : this.afterItsMoment(row);
  }
  async delete(userId: string, id: string) {
    const before = this.rows.length;
    this.rows = this.rows.filter((r) => !(r.userId === userId && r.id === id));
    return this.rows.length < before;
  }
  async deleteByTransfer(userId: string, transferId: string) {
    const before = this.rows.length;
    this.rows = this.rows.filter((r) => !(r.userId === userId && r.transferId === transferId));
    return before - this.rows.length;
  }
  async deleteByInflow(userId: string, inflowId: string) {
    const before = this.rows.length;
    this.rows = this.rows.filter((r) => !(r.userId === userId && r.inflowId === inflowId));
    return before - this.rows.length;
  }
  /** Test helper: drop every entry of an account (the pg cascade). */
  dropAccount(accountId: string) {
    this.rows = this.rows.filter((r) => r.accountId !== accountId);
  }
}
