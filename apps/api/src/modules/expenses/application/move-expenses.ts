import { err, ok, type Result } from 'neverthrow';
import { RECORD_CHANGED, type ExpenseDto, type MoveExpenses } from '@magermoney/contracts';
import { ConflictError, NotFoundError } from '../../../shared/errors/http.js';
import type { WriteDeps } from '../../../shared/idempotency/once.js';
import { createCategory } from './categories.js';
import { toExpenseDto } from './dto.js';

/**
 * One selection has no single Record-Version. Take the same locks as editOnce
 * in id order (two overlapping selections can arrive in opposite orders).
 * Refuse before writing anything, including a new destination.
 */
export function moveExpenses(
  deps: WriteDeps,
  userId: string,
  { items, newCategory }: MoveExpenses,
) {
  return deps.uow(async (repos): Promise<Result<ExpenseDto[], ConflictError | NotFoundError>> => {
    const ordered = [...items].sort((a, b) => a.id.localeCompare(b.id));
    for (const { id, version } of ordered) {
      await repos.edits.hold(userId, 'expenses/' + id);
      const row = await repos.expenses.findById(userId, id);
      if (!row) return err(new NotFoundError('expense', 'record_gone'));
      if (row.version !== version)
        return err(new ConflictError(RECORD_CHANGED, 'An expense changed'));
    }
    let created: string | undefined;
    if (newCategory !== undefined) {
      const result = await createCategory(repos)(userId, { name: newCategory });
      if (result.isErr()) return err(result.error);
      created = result.value.id;
    } else {
      const ids = [...new Set(items.map((i) => i.categoryId!))].sort();
      for (const id of ids)
        if (!(await repos.expenseCategories.hold(userId, id)))
          return err(new NotFoundError('category', 'record_gone'));
    }
    const moved: ExpenseDto[] = [];
    for (const { id, categoryId } of items) {
      const row = await repos.expenses.update(userId, id, { categoryId: created ?? categoryId! });
      if (!row) throw new Error('Locked expense disappeared');
      moved.push(toExpenseDto(row));
    }
    return ok(moved);
  });
}
