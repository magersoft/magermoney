import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import {
  CreateSpendInputSchema,
  UpdateSpendInputSchema,
  DeleteSpendInputSchema,
  SpendsFromBalanceInputSchema,
  SpendsQuerySchema,
  SpendDtoSchema,
  IdParamSchema,
  IdempotencyKeyHeaderSchema,
  RecordVersionHeaderSchema,
} from '@magermoney/contracts';
import type { AppDeps, AppEnv } from '../../../app.js';
import { requireUser } from '../../../shared/auth/middleware.js';
import { deletionBody } from '../../../shared/edits/deletion-body.js';
import { editOnce, deleteOnce } from '../../../shared/edits/edit-once.js';
import { createOnce, ONCE_ERRORS } from '../../../shared/idempotency/http.js';
import { ERRORS } from '../../accounts/http/routes.js';
import {
  createSpend,
  deleteSpend,
  updateSpend,
  distribute,
  lockedSpend,
} from '../application/spends.js';

const json = (schema: z.ZodType, description: string) => ({
  description,
  content: { 'application/json': { schema } },
});
const body = <T extends z.ZodType>(schema: T) => ({
  required: true,
  content: { 'application/json': { schema } },
});
const headers = IdempotencyKeyHeaderSchema.required();
const change = { params: IdParamSchema, headers: RecordVersionHeaderSchema.required() };
const security = [{ bearer: [] }];
export function spendRoutes(deps: AppDeps) {
  const r = new OpenAPIHono<AppEnv>();
  const guard = requireUser({ jwks: deps.jwks, secret: deps.jwtSecret });
  r.use('/spends', guard);
  r.use('/spends/*', guard);
  r.openapi(
    createRoute({
      method: 'get',
      path: '/spends',
      security,
      request: { query: SpendsQuerySchema },
      responses: { 200: json(z.array(SpendDtoSchema), 'Newest first'), ...ERRORS },
    }),
    async (c) => c.json(await deps.repos.spends.list(c.var.userId, c.req.valid('query')), 200),
  );
  // A fallback deployment must still understand movements and guard the existing journal.
  if (deps.spendsReadOnly) return r;
  r.openapi(
    createRoute({
      method: 'post',
      path: '/spends',
      security,
      request: { headers, body: body(CreateSpendInputSchema) },
      responses: { 201: json(SpendDtoSchema, 'Created'), ...ERRORS, ...ONCE_ERRORS },
    }),
    async (c) => {
      const input = c.req.valid('json');
      return createOnce(c, deps, input, (tx) =>
        createSpend({ ...deps, ...tx }, c.var.userId, input),
      );
    },
  );
  r.openapi(
    createRoute({
      method: 'post',
      path: '/spends/from-balance',
      security,
      request: { headers, body: body(SpendsFromBalanceInputSchema) },
      responses: { 201: json(z.array(SpendDtoSchema), 'Distributed'), ...ERRORS, ...ONCE_ERRORS },
    }),
    async (c) => {
      const input = c.req.valid('json');
      return createOnce(c, deps, input, (tx) =>
        distribute({ ...deps, ...tx }, c.var.userId, input),
      );
    },
  );
  r.openapi(
    createRoute({
      method: 'patch',
      path: '/spends/{id}',
      security,
      request: { ...change, body: body(UpdateSpendInputSchema) },
      responses: { 200: json(SpendDtoSchema, 'Updated'), ...ERRORS, ...ONCE_ERRORS },
    }),
    async (c) => {
      const input = c.req.valid('json');
      const { id } = c.req.valid('param');
      return editOnce(c, deps, {
        record: 'spends/' + id,
        read: (tx) => lockedSpend(tx, c.var.userId, id),
        asks: async () => false,
        run: (tx) => updateSpend({ ...deps, ...tx }, c.var.userId, id, input),
      });
    },
  );
  r.openapi(
    createRoute({
      method: 'delete',
      path: '/spends/{id}',
      security,
      request: change,
      responses: { 204: { description: 'Deleted' }, ...ERRORS },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const confirmation = DeleteSpendInputSchema.safeParse(await deletionBody(c.req));
      if (!confirmation.success)
        return c.json({ code: 'VALIDATION', message: 'Invalid confirmation' }, 400);
      return deleteOnce(c, deps, {
        record: 'spends/' + id,
        read: (tx) => lockedSpend(tx, c.var.userId, id),
        run: (tx) => deleteSpend({ ...deps, ...tx }, c.var.userId, id, confirmation.data.seen),
      });
    },
  );
  return r;
}
