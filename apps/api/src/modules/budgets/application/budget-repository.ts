import type { BudgetSpends } from '@magermoney/contracts';
export interface BudgetRow {
  spends?: BudgetSpends;
  /** Which state of the row this is; the repository says it (ADR 0031). */
  version?: string | undefined;
  id: string;
  userId: string;
  name: string;
  icon: string | null;
  monthlyLimit: string;
  currency: string;
  activeFrom: string; // YYYY-MM-DD
  activeTo: string | null; // YYYY-MM-DD
}
export type NewBudget = Omit<BudgetRow, 'spends' | 'id' | 'version' | 'userId'>;
export type BudgetPatch = Partial<NewBudget>;

export interface BudgetRepository {
  hold(userId: string, ids: string[]): Promise<void>;
  list(userId: string): Promise<BudgetRow[]>;
  findById(userId: string, id: string): Promise<BudgetRow | null>;
  insert(userId: string, data: NewBudget): Promise<BudgetRow>;
  update(userId: string, id: string, patch: BudgetPatch): Promise<BudgetRow | null>;
  delete(userId: string, id: string): Promise<boolean>;
}
