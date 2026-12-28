import { randomUUID } from 'node:crypto';
import { nextVersion } from '../../../shared/edits/memory-version.js';
import type {
  ExpensePatch,
  ExpenseRepository,
  ExpenseRow,
  NewExpense,
} from '../application/expense-repository.js';

export class MemoryExpenseRepository implements ExpenseRepository {
  constructor(public rows: ExpenseRow[] = []) {}
  private mine(userId: string) {
    return this.rows.filter((r) => r.userId === userId);
  }
  async list(userId: string) {
    return this.mine(userId).sort(
      (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
    );
  }
  async findById(userId: string, id: string) {
    return this.mine(userId).find((r) => r.id === id) ?? null;
  }
  async insert(userId: string, data: NewExpense) {
    const row: ExpenseRow = { ...data, id: randomUUID(), version: nextVersion(), userId };
    this.rows.push(row);
    return row;
  }
  async update(userId: string, id: string, patch: ExpensePatch) {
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
  async countByCategory(userId: string, categoryId: string) {
    return this.mine(userId).filter((r) => r.categoryId === categoryId).length;
  }
}
