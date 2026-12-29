import { randomUUID } from 'node:crypto';
import { nextInstant, nextVersion } from '../../../shared/edits/memory-version.js';
import type { MemoryAccountRepository } from '../../accounts/infrastructure/memory-account-repository.js';
import type {
  FrozenMonth,
  NewClosedSnapshot,
  NewLegacySnapshot,
  SnapshotRepository,
  SnapshotRow,
} from '../application/snapshot-repository.js';

const byKey = <T>(rows: T[], key: (r: T) => string) =>
  [...rows].sort((a, b) => key(a).localeCompare(key(b)));

/** Rows kept in the order the pg repository reads them in. */
const ordered = (r: SnapshotRow): SnapshotRow => ({
  ...r,
  balances: byKey(r.balances, (b) => b.accountId),
  rates: byKey(r.rates, (x) => x.base),
  totals: byKey(r.totals, (t) => t.currency),
});

export class MemorySnapshotRepository implements SnapshotRepository {
  public rows: SnapshotRow[] = [];
  constructor(accounts?: MemoryAccountRepository) {
    if (accounts)
      accounts.snapshotCountOf = (id) =>
        this.rows.filter((r) => r.balances.some((b) => b.accountId === id)).length;
  }
  private mine(userId: string) {
    return this.rows.filter((r) => r.userId === userId);
  }
  async list(userId: string) {
    return byKey(this.mine(userId), (r) => r.month).map(ordered);
  }
  async closes(userId: string) {
    return byKey(this.mine(userId), (r) => r.month).map(({ month, kind, takenOn, takenAt }) => ({
      month,
      kind,
      takenOn,
      takenAt,
    }));
  }
  async findById(userId: string, id: string) {
    const row = this.mine(userId).find((r) => r.id === id);
    return row ? ordered(row) : null;
  }
  async insertClosed(userId: string, data: NewClosedSnapshot) {
    if (this.mine(userId).some((r) => r.month === data.month)) return null;
    const row: SnapshotRow = {
      ...data,
      id: randomUUID(),
      version: nextVersion(),
      userId,
      kind: 'closed',
      takenAt: nextInstant(),
      totals: [],
    };
    this.rows.push(row);
    return ordered(row);
  }
  async replaceClosed(userId: string, id: string, data: FrozenMonth) {
    const row = this.mine(userId).find((r) => r.id === id && r.kind === 'closed');
    if (!row) return null;
    Object.assign(row, data, { version: nextVersion(), takenAt: nextInstant() });
    return ordered(row);
  }
  async insertLegacy(userId: string, rows: NewLegacySnapshot[]) {
    for (const r of rows)
      this.rows.push({
        ...r,
        id: randomUUID(),
        version: nextVersion(),
        userId,
        kind: 'legacy',
        takenAt: null,
        plannedOutgoUsd: null,
        balances: [],
        rates: [],
      });
    return rows.length;
  }
  async deleteLegacy(userId: string, months: string[]) {
    const before = this.rows.length;
    this.rows = this.rows.filter(
      (r) => !(r.userId === userId && r.kind === 'legacy' && months.includes(r.month)),
    );
    return before - this.rows.length;
  }
}
