import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import {
  ExpenseCategoryDtoSchema,
  ExpenseCategoryInputSchema,
  ExpenseDtoSchema,
  ExpenseInputSchema,
  MoveExpensesSchema,
  IdempotencyKeyHeaderSchema,
  IdParamSchema,
  UpdateExpenseCategoryInputSchema,
  UpdateExpenseInputSchema,
  RecordVersionHeaderSchema,
} from '@magermoney/contracts';
import type { AppDeps, AppEnv } from '../../../app.js';
import { requireUser } from '../../../shared/auth/middleware.js';
import { deleteOnce, editOnce, readsAs } from '../../../shared/edits/edit-once.js';
import { createOnce, ONCE_ERRORS } from '../../../shared/idempotency/http.js';
import { ERRORS } from '../../accounts/http/routes.js';
import {
  createCategory,
  deleteCategory,
  listCategories,
  updateCategory,
} from '../application/categories.js';
import { deleteExpense } from '../application/delete-expense.js';
import { toCategoryDto, toExpenseDto } from '../application/dto.js';
import { moveExpenses } from '../application/move-expenses.js';
import { listExpenses } from '../application/list-expenses.js';
import { createExpense, updateExpense, type ExpenseDeps } from '../application/save-expense.js';

const json = (schema: z.ZodTypeAny, description: string) => ({
  description,
  content: { 'application/json': { schema } },
});
const body = <S extends z.ZodTypeAny>(schema: S) => ({
  content: { 'application/json': { schema } },
});

export function expenseRoutes(deps: AppDeps) {
  const r = new OpenAPIHono<AppEnv>();
  const uc: ExpenseDeps = {
    uow: deps.uow,
    repos: deps.repos,
    registry: deps.registry,
    clock: deps.clock,
  };
  const guard = requireUser({ jwks: deps.jwks, secret: deps.jwtSecret });
  r.use('/expense-categories', guard);
  r.use('/expense-categories/*', guard);
  r.use('/expenses', guard);
  r.use('/expenses/*', guard);

  r.openapi(
    createRoute({
      method: 'get',
      path: '/expense-categories',
      security: [{ bearer: [] }],
      responses: { 200: json(z.array(ExpenseCategoryDtoSchema), 'By sort order'), ...ERRORS },
    }),
    async (c) => c.json(await listCategories(deps.repos)(c.var.userId), 200),
  );
  r.openapi(
    createRoute({
      method: 'post',
      path: '/expense-categories',
      security: [{ bearer: [] }],
      request: { headers: IdempotencyKeyHeaderSchema, body: body(ExpenseCategoryInputSchema) },
      responses: { 201: json(ExpenseCategoryDtoSchema, 'Created'), ...ERRORS, ...ONCE_ERRORS },
    }),
    async (c) => {
      const input = c.req.valid('json');
      return createOnce(c, deps, input, (tx) => createCategory(tx.repos)(c.var.userId, input));
    },
  );
  r.openapi(
    createRoute({
      method: 'patch',
      path: '/expense-categories/{id}',
      security: [{ bearer: [] }],
      request: {
        headers: RecordVersionHeaderSchema,
        params: IdParamSchema,
        body: body(UpdateExpenseCategoryInputSchema),
      },
      responses: { 200: json(ExpenseCategoryDtoSchema, 'Updated'), ...ERRORS },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const input = c.req.valid('json');
      return editOnce(c, deps, {
        record: `expense-categories/${id}`,
        read: async ({ repos }) => {
          const row = await repos.expenseCategories.findById(c.var.userId, id);
          return row && toCategoryDto(row);
        },
        asks: input,
        run: (tx) => updateCategory(tx.repos)(c.var.userId, id, input),
      });
    },
  );
  r.openapi(
    createRoute({
      method: 'delete',
      path: '/expense-categories/{id}',
      security: [{ bearer: [] }],
      request: { headers: RecordVersionHeaderSchema, params: IdParamSchema },
      responses: { 204: { description: 'Deleted' }, ...ERRORS },
    }),
    async (c) => {
      const { id } = c.req.valid('param');

      return deleteOnce(c, deps, {
        record: `expense-categories/${id}`,
        read: async ({ repos }) => {
          const row = await repos.expenseCategories.findById(c.var.userId, id);
          return row && toCategoryDto(row);
        },
        run: (tx) => deleteCategory(tx.repos)(c.var.userId, id),
      });
    },
  );

  r.openapi(
    createRoute({
      method: 'get',
      path: '/expenses',
      security: [{ bearer: [] }],
      responses: { 200: json(z.array(ExpenseDtoSchema), 'Including ended expenses'), ...ERRORS },
    }),
    async (c) => c.json(await listExpenses(deps.repos)(c.var.userId), 200),
  );
  r.openapi(
    createRoute({
      method: 'post',
      path: '/expenses',
      security: [{ bearer: [] }],
      request: { headers: IdempotencyKeyHeaderSchema, body: body(ExpenseInputSchema) },
      responses: { 201: json(ExpenseDtoSchema, 'Created'), ...ERRORS, ...ONCE_ERRORS },
    }),
    async (c) => {
      const input = c.req.valid('json');
      return createOnce(c, deps, input, (tx) =>
        createExpense({ ...uc, ...tx })(c.var.userId, input),
      );
    },
  );
  r.openapi(
    createRoute({
      method: 'post',
      path: '/expenses/move',
      security: [{ bearer: [] }],
      request: { headers: IdempotencyKeyHeaderSchema, body: body(MoveExpensesSchema) },
      responses: {
        201: json(z.array(ExpenseDtoSchema), 'Moved expenses'),
        ...ERRORS,
        ...ONCE_ERRORS,
      },
    }),
    async (c) => {
      const input = c.req.valid('json');
      return createOnce(c, deps, input, (tx) => moveExpenses(tx, c.var.userId, input));
    },
  );
  r.openapi(
    createRoute({
      method: 'patch',
      path: '/expenses/{id}',
      security: [{ bearer: [] }],
      request: {
        headers: RecordVersionHeaderSchema,
        params: IdParamSchema,
        body: body(UpdateExpenseInputSchema),
      },
      responses: { 200: json(ExpenseDtoSchema, 'Updated'), ...ERRORS },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const input = c.req.valid('json');
      return editOnce(c, deps, {
        record: `expenses/${id}`,
        read: async ({ repos }) => {
          const row = await repos.expenses.findById(c.var.userId, id);
          return row && toExpenseDto(row);
        },
        // A category typed in is asked for by its name and kept by its id.
        asks: async (current, { repos }) => {
          const { categoryName, ...fields } = input;
          if (!readsAs(current, fields)) return false;
          if (categoryName === undefined) return true;
          const named = await repos.expenseCategories.findByName(c.var.userId, categoryName);
          return named?.id === current.categoryId;
        },
        run: (tx) => updateExpense({ ...uc, ...tx })(c.var.userId, id, input),
      });
    },
  );
  r.openapi(
    createRoute({
      method: 'delete',
      path: '/expenses/{id}',
      security: [{ bearer: [] }],
      request: { headers: RecordVersionHeaderSchema, params: IdParamSchema },
      responses: { 204: { description: 'Deleted' }, ...ERRORS },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      return deleteOnce(c, deps, {
        record: `expenses/${id}`,
        read: async ({ repos }) => {
          const row = await repos.expenses.findById(c.var.userId, id);
          return row && toExpenseDto(row);
        },
        run: (tx) => deleteExpense(tx.repos)(c.var.userId, id),
      });
    },
  );
  return r;
}
