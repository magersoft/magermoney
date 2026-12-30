import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import {
  CreateSpendInputSchema,
  ErrorDtoSchema,
  UpdateSpendInputSchema,
  DeleteSpendInputSchema,
  SpendsFromBalanceInputSchema,
  SpendsPageSchema,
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
// The full order key survives edits and deletion of the last returned row.
// Preserve the original microseconds rather than round-tripping through Date.
const position = z.object({ spentOn: z.iso.date(), createdAt: z.iso.datetime(), id: z.uuid() });
function cursor({ spentOn, createdAt, id }: z.infer<typeof position>) {
  return Buffer.from(JSON.stringify({ spentOn, createdAt, id })).toString('base64url');
}
function decode(value: string) {
  try {
    const row = position.parse(JSON.parse(Buffer.from(value, 'base64url').toString()));
    return cursor(row) === value ? row : null;
  } catch {
    return null;
  }
}
const writeErrors = {
  ...ERRORS,
  503: json(ErrorDtoSchema, 'Spend writes are temporarily disabled'),
};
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
      responses: { 200: json(SpendsPageSchema, 'Newest first'), ...ERRORS },
    }),
    async (c) => {
      const { before, limit, ...filters } = c.req.valid('query');
      const start = before ? decode(before) : null;
      if (before && !start)
        return c.json({ code: 'VALIDATION', message: 'Invalid spend cursor' }, 400);
      const rows = await deps.repos.spends.list(c.var.userId, {
        ...filters,
        limit: limit + 1,
        ...(start ? { before: start } : {}),
      });
      const items = rows.slice(0, limit);
      return c.json({ items, next: rows.length > limit ? cursor(items[limit - 1]!) : null }, 200);
    },
  );
  // A fallback deployment must still understand movements and guard the existing journal.
  // The client treats 404 on DELETE as success. Refuse before consuming any write key.
  if (deps.spendsReadOnly) {
    const unavailable = () =>
      Response.json(
        { code: 'spends_read_only', message: 'Spend writes are temporarily disabled' },
        { status: 503 },
      );
    r.on('POST', ['/spends', '/spends/from-balance'], unavailable);
    r.on(['PATCH', 'DELETE'], '/spends/:id', unavailable);
  }
  r.openapi(
    createRoute({
      method: 'post',
      path: '/spends',
      security,
      request: { headers, body: body(CreateSpendInputSchema) },
      responses: { 201: json(SpendDtoSchema, 'Created'), ...writeErrors, ...ONCE_ERRORS },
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
      responses: {
        201: json(z.array(SpendDtoSchema), 'Distributed'),
        ...writeErrors,
        ...ONCE_ERRORS,
      },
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
      responses: { 200: json(SpendDtoSchema, 'Updated'), ...writeErrors, ...ONCE_ERRORS },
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
      responses: { 204: { description: 'Deleted' }, ...writeErrors },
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
