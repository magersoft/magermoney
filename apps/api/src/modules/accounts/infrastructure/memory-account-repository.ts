import { randomUUID } from 'node:crypto';
import { nextVersion } from '../../../shared/edits/memory-version.js';
import type {
  AccountPatch,
  AccountRepository,
  AccountRow,
  NewAccount,
  OpeningBalance,
} from '../application/account-repository.js';
import type { MemoryBalanceRepository } from './memory-balance-repository.js';

type Stored = Omit<
  AccountRow,
  'versionWithAmount' | 'balance' | 'balanceRecordedAt' | 'balanceDeclaredAt' | 'firstBalance'
>;

export class MemoryAccountRepository implements AccountRepository {
  public rows: Stored[] = [];
  /** The legacy slot points at a link that already existed when it was set. */
  private readonly mirrored = new WeakSet<Stored>();
  /** Transfer counts per account, set by MemoryTransferRepository. */
  public transferCounts = new Map<string, number>();
  /** How many inflows were credited to an account; MemoryInflowRepository plugs itself in here. */
  public inflowCountOf: (accountId: string) => number = () => 0;
  /** How many Snapshots hold an account; MemorySnapshotRepository plugs itself in here. */
  public snapshotCountOf: (accountId: string) => number = () => 0;
  constructor(private readonly balances: MemoryBalanceRepository) {}

  private async withBalance(row: Stored): Promise<AccountRow> {
    const latest = await this.balances.latest(row.userId, row.id);
    const declared = await this.balances.latestDeclared(row.userId, row.id);
    return {
      ...row,
      versionWithAmount: `${row.version}.${latest?.version ?? ''}`,
      balance: latest?.amount ?? null,
      balanceRecordedAt: latest?.recordedAt ?? null,
      balanceDeclaredAt: declared?.recordedAt ?? null,
      firstBalance: this.balances.firstDeclared(row.userId, row.id),
    };
  }
  private mine(userId: string) {
    return this.rows.filter((r) => r.userId === userId);
  }
  async list(userId: string) {
    const rows = [...this.mine(userId)].sort(
      (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
    );
    return Promise.all(rows.map((r) => this.withBalance(r)));
  }
  async findById(userId: string, id: string) {
    const row = this.mine(userId).find((r) => r.id === id);
    return row ? this.withBalance(row) : null;
  }
  async lock(userId: string, ids: string[]) {
    const rows = this.mine(userId).filter((r) => ids.includes(r.id));
    return Promise.all(rows.map((r) => this.withBalance(r)));
  }
  async lockAll() {}
  async create(userId: string, data: NewAccount, opening?: OpeningBalance) {
    const row: Stored = {
      ...data,
      id: randomUUID(),
      version: nextVersion(),
      userId,
      archivedAt: null,
      goalId: null,
      goalIds: [],
    };
    this.rows.push(row);
    if (opening)
      await this.balances.insert(userId, {
        accountId: row.id,
        amount: opening.amount,
        recordedAt: opening.recordedAt,
        origin: 'manual',
        transferId: null,
        note: opening.note ?? null,
      });
    return this.withBalance(row);
  }
  async update(userId: string, id: string, patch: AccountPatch) {
    const row = this.mine(userId).find((r) => r.id === id);
    if (!row) return null;
    if (patch.goalIds && row.goalId && !patch.goalIds.includes(row.goalId)) {
      row.goalId = null;
      this.mirrored.delete(row);
    }
    if (patch.goalId !== undefined && patch.goalId !== row.goalId) {
      const ids = new Set(row.goalIds);
      if (row.goalId && !this.mirrored.has(row)) ids.delete(row.goalId);
      this.mirrored.delete(row);
      if (patch.goalId) {
        if (ids.has(patch.goalId)) this.mirrored.add(row);
        ids.add(patch.goalId);
      }
      row.goalIds = [...ids].sort();
    }
    Object.assign(row, patch, { version: nextVersion() });
    return this.withBalance(row);
  }
  async listByGoal(userId: string, goalId: string) {
    const rows = this.mine(userId).filter(
      (r) => r.goalIds?.includes(goalId) || r.goalId === goalId,
    );
    return Promise.all(rows.map((r) => this.withBalance(r)));
  }
  async setGoal(userId: string, accountId: string, goalId: string | null) {
    const row = this.mine(userId).find((r) => r.id === accountId);
    if (!row) return null;
    return this.update(userId, accountId, { goalId });
  }
  async clearGoal(userId: string, goalId: string) {
    const rows = this.mine(userId).filter(
      (r) => r.goalIds?.includes(goalId) || r.goalId === goalId,
    );
    for (const r of rows)
      await this.update(userId, r.id, { goalIds: (r.goalIds ?? []).filter((id) => id !== goalId) });
    return rows.length;
  }
  async setArchived(userId: string, id: string, archivedAt: string | null) {
    const row = this.mine(userId).find((r) => r.id === id);
    if (!row) return null;
    row.archivedAt = archivedAt;
    row.version = nextVersion();
    return this.withBalance(row);
  }
  async delete(userId: string, id: string) {
    const row = this.mine(userId).find((r) => r.id === id);
    if (!row) return 'not_found' as const;
    if ((this.transferCounts.get(id) ?? 0) > 0) return 'has_transfers' as const;
    if (this.inflowCountOf(id) > 0) return 'has_inflows' as const;
    if (this.snapshotCountOf(id) > 0) return 'has_snapshots' as const;
    this.rows = this.rows.filter((r) => r !== row);
    this.balances.dropAccount(id);
    return 'deleted' as const;
  }
  async reorder(userId: string, ids: string[]) {
    const mine = this.mine(userId);
    if (!ids.every((id) => mine.some((r) => r.id === id))) return false;
    ids.forEach((id, i) => {
      const row = mine.find((r) => r.id === id);
      if (row) Object.assign(row, { sortOrder: i, version: nextVersion() });
    });
    return true;
  }
  async countEntries(userId: string, id: string) {
    return (await this.balances.listByAccount(userId, id, Number.MAX_SAFE_INTEGER)).length;
  }
}
