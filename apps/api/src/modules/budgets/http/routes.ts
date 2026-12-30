import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import {
  BudgetDtoSchema,
  BudgetSpendsSchema,
  BudgetInputSchema,
  IdempotencyKeyHeaderSchema,
  IdParamSchema,
  UpdateBudgetInputSchema,
  RecordVersionHeaderSchema,
} from '@magermoney/contracts';
import type { AppDeps, AppEnv } from '../../../app.js';
import { requireUser } from '../../../shared/auth/middleware.js';
import { deleteOnce, editOnce } from '../../../shared/edits/edit-once.js';
import { createOnce, ONCE_ERRORS } from '../../../shared/idempotency/http.js';
import { ERRORS } from '../../accounts/http/routes.js';
import {
  createBudget,
  deleteBudget,
  listBudgets,
  updateBudget,
  type BudgetDeps,
} from '../application/budgets.js';
import { toBudgetDto } from '../application/dto.js';

const json = (schema: z.ZodTypeAny, description: string) => ({
  description,
  content: { 'application/json': { schema } },
});
const body = <S extends z.ZodTypeAny>(schema: S) => ({
  content: { 'application/json': { schema } },
});

export function budgetRoutes(deps: AppDeps) {
  const r = new OpenAPIHono<AppEnv>();
  const uc: BudgetDeps = {
    uow: deps.uow,
    repos: deps.repos,
    registry: deps.registry,
    clock: deps.clock,
  };
  const guard = requireUser({ jwks: deps.jwks, secret: deps.jwtSecret });
  r.use('/budgets', guard);
  r.use('/budgets/*', guard);

  r.openapi(
    createRoute({
      method: 'get',
      path: '/budgets',
      security: [{ bearer: [] }],
      responses: { 200: json(z.array(BudgetDtoSchema), 'Including ended budgets'), ...ERRORS },
    }),
    async (c) => c.json(await listBudgets(uc)(c.var.userId), 200),
  );
  r.openapi(
    createRoute({
      method: 'post',
      path: '/budgets',
      security: [{ bearer: [] }],
      request: { headers: IdempotencyKeyHeaderSchema, body: body(BudgetInputSchema) },
      responses: { 201: json(BudgetDtoSchema, 'Created'), ...ERRORS, ...ONCE_ERRORS },
    }),
    async (c) => {
      const input = c.req.valid('json');
      return createOnce(c, deps, input, (tx) =>
        createBudget({ ...uc, ...tx })(c.var.userId, input),
      );
    },
  );
  r.openapi(
    createRoute({
      method: 'patch',
      path: '/budgets/{id}',
      security: [{ bearer: [] }],
      request: {
        headers: RecordVersionHeaderSchema,
        params: IdParamSchema,
        body: body(UpdateBudgetInputSchema),
      },
      responses: { 200: json(BudgetDtoSchema, 'Updated'), ...ERRORS },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const input = c.req.valid('json');
      return editOnce(c, deps, {
        record: `budgets/${id}`,
        read: async ({ repos }) => {
          const row = await repos.budgets.findById(c.var.userId, id);
          return row && toBudgetDto(row);
        },
        asks: input,
        run: (tx) => updateBudget({ ...uc, ...tx })(c.var.userId, id, input),
      });
    },
  );
  r.openapi(
    createRoute({
      method: 'delete',
      path: '/budgets/{id}',
      security: [{ bearer: [] }],
      request: { headers: RecordVersionHeaderSchema, params: IdParamSchema },
      responses: { 204: { description: 'Deleted' }, ...ERRORS },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      // Earlier clients send no body, sometimes with a JSON content type.
      const text = await c.req.text();
      const confirmation = z
        .object({ spends: BudgetSpendsSchema.optional() })
        .safeParse(text ? await c.req.json().catch(() => null) : {});
      if (!confirmation.success)
        return c.json({ code: 'VALIDATION', message: 'Invalid confirmation' }, 400);
      return deleteOnce(c, deps, {
        record: `budgets/${id}`,
        read: async ({ repos }) => {
          const row = await repos.budgets.findById(c.var.userId, id);
          return row && toBudgetDto(row);
        },
        run: (tx) => deleteBudget({ ...uc, ...tx })(c.var.userId, id, confirmation.data.spends),
      });
    },
  );
  return r;
}
