import { randomUUID } from 'node:crypto';
import { nextVersion } from '../../../shared/edits/memory-version.js';
import type {
  BudgetPatch,
  BudgetRepository,
  BudgetRow,
  NewBudget,
} from '../application/budget-repository.js';

export class MemoryBudgetRepository implements BudgetRepository {
  constructor(public rows: BudgetRow[] = []) {}
  totals: (user: string, id: string) => { count: number; total: string } = () => ({
    count: 0,
    total: '0',
  });
  private mine(userId: string) {
    return this.rows
      .filter((r) => r.userId === userId)
      .map((r) => Object.assign(r, { spends: this.totals(userId, r.id) }));
  }
  async hold() {}
  async list(userId: string) {
    return this.mine(userId).sort(
      (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
    );
  }
  async findById(userId: string, id: string) {
    return this.mine(userId).find((r) => r.id === id) ?? null;
  }
  async insert(userId: string, data: NewBudget) {
    const row: BudgetRow = { ...data, id: randomUUID(), version: nextVersion(), userId };
    this.rows.push(row);
    return row;
  }
  async update(userId: string, id: string, patch: BudgetPatch) {
    const row = await this.findById(userId, id);
    if (!row) return null;
    Object.assign(row, patch, { version: nextVersion() });
    return row;
  }
  async delete(userId: string, id: string) {
    const before = this.rows.length;
    this.rows = this.rows.filter((r) => !(r.userId === userId && r.id === id));
    return this.rows.length < before;
  }
}
