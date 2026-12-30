import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import {
  CreatedInflowSchema,
  LegacyIncomeSchema,
  DeleteInflowQuerySchema,
  CreateInflowInputSchema,
  IdempotencyKeyHeaderSchema,
  IdParamSchema,
  InflowDtoSchema,
  InflowsQuerySchema,
  UpdateInflowInputSchema,
  RecordVersionHeaderSchema,
} from '@magermoney/contracts';
import type { AppDeps, AppEnv } from '../../../app.js';
import { requireUser } from '../../../shared/auth/middleware.js';
import { deleteOnce, editOnce } from '../../../shared/edits/edit-once.js';
import { createOnce, ONCE_ERRORS } from '../../../shared/idempotency/http.js';
import { ERRORS } from '../../accounts/http/routes.js';
import { createInflow, type InflowDeps } from '../application/create-inflow.js';
import { deleteInflow } from '../application/delete-inflow.js';
import { getInflow, listInflows } from '../application/list-inflows.js';
import { updateInflow } from '../application/update-inflow.js';

const json = (schema: z.ZodTypeAny, description: string) => ({
  description,
  content: { 'application/json': { schema } },
});

export function inflowRoutes(deps: AppDeps) {
  const r = new OpenAPIHono<AppEnv>();
  const uc: InflowDeps = {
    uow: deps.uow,
    repos: deps.repos,
    registry: deps.registry,
    clock: deps.clock,
  };
  r.use('/legacy-income', requireUser({ jwks: deps.jwks, secret: deps.jwtSecret }));
  r.openapi(
    createRoute({
      method: 'get',
      path: '/legacy-income',
      security: [{ bearer: [] }],
      responses: { 200: json(z.array(LegacyIncomeSchema), 'Imported calendar months'), ...ERRORS },
    }),
    async (c) => c.json(await deps.repos.inflows.legacy(c.var.userId), 200),
  );
  r.use('/inflows', requireUser({ jwks: deps.jwks, secret: deps.jwtSecret }));
  r.use('/inflows/*', requireUser({ jwks: deps.jwks, secret: deps.jwtSecret }));

  r.openapi(
    createRoute({
      method: 'get',
      path: '/inflows',
      security: [{ bearer: [] }],
      request: { query: InflowsQuerySchema },
      responses: { 200: json(z.array(InflowDtoSchema), 'Newest first'), ...ERRORS },
    }),
    async (c) => c.json(await listInflows(uc)(c.var.userId, c.req.valid('query')), 200),
  );
  r.openapi(
    createRoute({
      method: 'post',
      path: '/inflows',
      security: [{ bearer: [] }],
      request: {
        headers: IdempotencyKeyHeaderSchema,
        body: { content: { 'application/json': { schema: CreateInflowInputSchema } } },
      },
      responses: { 201: json(CreatedInflowSchema, 'Created'), ...ERRORS, ...ONCE_ERRORS },
    }),
    async (c) => {
      const input = c.req.valid('json');
      return createOnce(c, deps, input, (tx) =>
        createInflow({ ...uc, ...tx })(c.var.userId, input),
      );
    },
  );
  r.openapi(
    createRoute({
      method: 'patch',
      path: '/inflows/{id}',
      security: [{ bearer: [] }],
      request: {
        headers: RecordVersionHeaderSchema,
        params: IdParamSchema,
        body: { content: { 'application/json': { schema: UpdateInflowInputSchema } } },
      },
      responses: { 200: json(InflowDtoSchema, 'Updated'), ...ERRORS },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const input = c.req.valid('json');
      return editOnce(c, deps, {
        record: `inflows/${id}`,
        read: (tx) => getInflow({ ...uc, ...tx })(c.var.userId, id),
        asks: input,
        run: (tx) => updateInflow({ ...uc, ...tx })(c.var.userId, id, input),
      });
    },
  );
  r.openapi(
    createRoute({
      method: 'delete',
      path: '/inflows/{id}',
      security: [{ bearer: [] }],
      request: {
        headers: RecordVersionHeaderSchema,
        params: IdParamSchema,
        query: DeleteInflowQuerySchema,
      },
      responses: { 204: { description: 'Deleted' }, ...ERRORS },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const { previous, sourceVersion } = c.req.valid('query');
      const undo =
        previous && sourceVersion !== undefined ? { previous, sourceVersion } : undefined;
      return deleteOnce(c, deps, {
        record: `inflows/${id}`,
        read: (tx) => getInflow({ ...uc, ...tx })(c.var.userId, id),
        run: (tx) => deleteInflow({ ...uc, ...tx })(c.var.userId, id, undo),
      });
    },
  );
  return r;
}
