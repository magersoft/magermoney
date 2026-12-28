import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import {
  IdParamSchema,
  IncomeSourceDtoSchema,
  IncomeSourceInputSchema,
  IdempotencyKeyHeaderSchema,
  UpdateIncomeSourceInputSchema,
  RecordVersionHeaderSchema,
} from '@magermoney/contracts';
import type { AppDeps, AppEnv } from '../../../app.js';
import { requireUser } from '../../../shared/auth/middleware.js';
import { deleteOnce, editOnce } from '../../../shared/edits/edit-once.js';
import { createOnce, ONCE_ERRORS } from '../../../shared/idempotency/http.js';
import { ERRORS } from '../../accounts/http/routes.js';
import { createIncomeSource, type IncomeSourceDeps } from '../application/create-income-source.js';
import { deleteIncomeSource } from '../application/delete-income-source.js';
import { toIncomeSourceDto } from '../application/dto.js';
import { listIncomeSources } from '../application/list-income-sources.js';
import { updateIncomeSource } from '../application/update-income-source.js';

const json = (schema: z.ZodTypeAny, description: string) => ({
  description,
  content: { 'application/json': { schema } },
});

export function incomeSourceRoutes(deps: AppDeps) {
  const r = new OpenAPIHono<AppEnv>();
  const uc: IncomeSourceDeps = {
    uow: deps.uow,
    repos: deps.repos,
    registry: deps.registry,
    clock: deps.clock,
  };
  r.use('/income-sources', requireUser({ jwks: deps.jwks, secret: deps.jwtSecret }));
  r.use('/income-sources/*', requireUser({ jwks: deps.jwks, secret: deps.jwtSecret }));

  r.openapi(
    createRoute({
      method: 'get',
      path: '/income-sources',
      security: [{ bearer: [] }],
      responses: {
        200: json(
          z.array(IncomeSourceDtoSchema),
          'Every source, ended ones included, with its monthly net',
        ),
        ...ERRORS,
      },
    }),
    async (c) => c.json(await listIncomeSources(uc)(c.var.userId), 200),
  );
  r.openapi(
    createRoute({
      method: 'post',
      path: '/income-sources',
      security: [{ bearer: [] }],
      request: {
        headers: IdempotencyKeyHeaderSchema,
        body: { content: { 'application/json': { schema: IncomeSourceInputSchema } } },
      },
      responses: { 201: json(IncomeSourceDtoSchema, 'Created'), ...ERRORS, ...ONCE_ERRORS },
    }),
    async (c) => {
      const input = c.req.valid('json');
      return createOnce(c, deps, input, (tx) =>
        createIncomeSource({ ...uc, ...tx })(c.var.userId, input),
      );
    },
  );
  r.openapi(
    createRoute({
      method: 'patch',
      path: '/income-sources/{id}',
      security: [{ bearer: [] }],
      request: {
        headers: RecordVersionHeaderSchema,
        params: IdParamSchema,
        body: { content: { 'application/json': { schema: UpdateIncomeSourceInputSchema } } },
      },
      responses: { 200: json(IncomeSourceDtoSchema, 'Updated'), ...ERRORS },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const input = c.req.valid('json');
      return editOnce(c, deps, {
        record: `income-sources/${id}`,
        read: async ({ repos }) => {
          const row = await repos.incomeSources.findById(c.var.userId, id);
          return row && toIncomeSourceDto(row, deps.registry);
        },
        asks: input,
        run: (tx) => updateIncomeSource({ ...uc, ...tx })(c.var.userId, id, input),
      });
    },
  );
  r.openapi(
    createRoute({
      method: 'delete',
      path: '/income-sources/{id}',
      security: [{ bearer: [] }],
      request: { headers: RecordVersionHeaderSchema, params: IdParamSchema },
      responses: { 204: { description: 'Deleted' }, ...ERRORS },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      return deleteOnce(c, deps, {
        record: `income-sources/${id}`,
        read: async ({ repos }) => {
          const row = await repos.incomeSources.findById(c.var.userId, id);
          return row && toIncomeSourceDto(row, deps.registry);
        },
        run: (tx) => deleteIncomeSource({ ...uc, ...tx })(c.var.userId, id),
      });
    },
  );
  return r;
}
