import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import {
  CreateTransferInputSchema,
  IdempotencyKeyHeaderSchema,
  IdParamSchema,
  TransferDtoSchema,
  TransfersQuerySchema,
  UpdateTransferInputSchema,
  RecordVersionHeaderSchema,
} from '@magermoney/contracts';
import type { AppDeps, AppEnv } from '../../../app.js';
import { requireUser } from '../../../shared/auth/middleware.js';
import { deleteOnce, editOnce } from '../../../shared/edits/edit-once.js';
import { createOnce, ONCE_ERRORS } from '../../../shared/idempotency/http.js';
import { ERRORS } from '../../accounts/http/routes.js';
import { createTransfer, type TransferDeps } from '../application/create-transfer.js';
import { deleteTransfer } from '../application/delete-transfer.js';
import { getTransfer, listTransfers } from '../application/list-transfers.js';
import { updateTransfer } from '../application/update-transfer.js';

const json = (schema: z.ZodTypeAny, description: string) => ({
  description,
  content: { 'application/json': { schema } },
});

export function transferRoutes(deps: AppDeps) {
  const r = new OpenAPIHono<AppEnv>();
  const uc: TransferDeps = {
    uow: deps.uow,
    repos: deps.repos,
    registry: deps.registry,
    clock: deps.clock,
  };
  r.use('/transfers', requireUser({ jwks: deps.jwks, secret: deps.jwtSecret }));
  r.use('/transfers/*', requireUser({ jwks: deps.jwks, secret: deps.jwtSecret }));

  r.openapi(
    createRoute({
      method: 'get',
      path: '/transfers',
      security: [{ bearer: [] }],
      request: { query: TransfersQuerySchema },
      responses: { 200: json(z.array(TransferDtoSchema), 'Newest first'), ...ERRORS },
    }),
    async (c) => c.json(await listTransfers(uc)(c.var.userId, c.req.valid('query')), 200),
  );
  r.openapi(
    createRoute({
      method: 'post',
      path: '/transfers',
      security: [{ bearer: [] }],
      request: {
        headers: IdempotencyKeyHeaderSchema,
        body: { content: { 'application/json': { schema: CreateTransferInputSchema } } },
      },
      responses: { 201: json(TransferDtoSchema, 'Created'), ...ERRORS, ...ONCE_ERRORS },
    }),
    async (c) => {
      const input = c.req.valid('json');
      return createOnce(c, deps, input, (tx) =>
        createTransfer({ ...uc, ...tx })(c.var.userId, input),
      );
    },
  );
  r.openapi(
    createRoute({
      method: 'patch',
      path: '/transfers/{id}',
      security: [{ bearer: [] }],
      request: {
        headers: RecordVersionHeaderSchema,
        params: IdParamSchema,
        body: { content: { 'application/json': { schema: UpdateTransferInputSchema } } },
      },
      responses: { 200: json(TransferDtoSchema, 'Updated'), ...ERRORS },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const input = c.req.valid('json');
      return editOnce(c, deps, {
        record: `transfers/${id}`,
        read: (tx) => getTransfer({ ...uc, ...tx })(c.var.userId, id),
        asks: input,
        run: (tx) => updateTransfer({ ...uc, ...tx })(c.var.userId, id, input),
      });
    },
  );
  r.openapi(
    createRoute({
      method: 'delete',
      path: '/transfers/{id}',
      security: [{ bearer: [] }],
      request: { headers: RecordVersionHeaderSchema, params: IdParamSchema },
      responses: { 204: { description: 'Deleted' }, ...ERRORS },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      return deleteOnce(c, deps, {
        record: `transfers/${id}`,
        read: (tx) => getTransfer({ ...uc, ...tx })(c.var.userId, id),
        run: (tx) => deleteTransfer({ ...uc, ...tx })(c.var.userId, id),
      });
    },
  );
  return r;
}
