import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import {
  CloseMonthInputSchema,
  ErrorDtoSchema,
  IdempotencyKeyHeaderSchema,
  IdParamSchema,
  RetakeInputSchema,
  SnapshotDtoSchema,
  RecordVersionHeaderSchema,
} from '@magermoney/contracts';
import type { AppDeps, AppEnv } from '../../../app.js';
import { requireUser } from '../../../shared/auth/middleware.js';
import { editOnce } from '../../../shared/edits/edit-once.js';
import { createOnce } from '../../../shared/idempotency/http.js';
import { ERRORS } from '../../accounts/http/routes.js';
import { closeMonth } from '../application/close.js';
import { toSnapshotDto } from '../application/dto.js';
import type { SnapshotDeps } from '../application/freeze.js';
import { retakeSnapshot } from '../application/retake.js';
import { listSnapshots } from '../application/snapshots.js';

const json = (schema: z.ZodTypeAny, description: string) => ({
  description,
  content: { 'application/json': { schema } },
});
const body = <S extends z.ZodTypeAny>(schema: S) => ({
  content: { 'application/json': { schema } },
});

export function snapshotRoutes(deps: AppDeps) {
  const r = new OpenAPIHono<AppEnv>();
  const uc: SnapshotDeps = {
    uow: deps.uow,
    repos: deps.repos,
    registry: deps.registry,
    clock: deps.clock,
  };
  const guard = requireUser({ jwks: deps.jwks, secret: deps.jwtSecret });
  r.use('/snapshots', guard);
  r.use('/snapshots/*', guard);

  r.openapi(
    createRoute({
      method: 'get',
      path: '/snapshots',
      security: [{ bearer: [] }],
      responses: {
        200: json(z.array(SnapshotDtoSchema), 'Every closed or imported month, by month'),
        ...ERRORS,
      },
    }),
    async (c) => c.json(await listSnapshots(deps.repos)(c.var.userId), 200),
  );
  r.openapi(
    createRoute({
      method: 'post',
      path: '/snapshots',
      security: [{ bearer: [] }],
      request: { headers: IdempotencyKeyHeaderSchema, body: body(CloseMonthInputSchema) },
      responses: {
        201: json(SnapshotDtoSchema, 'The month, closed'),
        ...ERRORS,
        422: json(ErrorDtoSchema, 'Something planned has no rate that day, or the key was reused'),
      },
    }),
    async (c) => {
      const input = c.req.valid('json');
      return createOnce(c, deps, input, (tx) => closeMonth({ ...uc, ...tx })(c.var.userId, input));
    },
  );
  r.openapi(
    createRoute({
      method: 'post',
      path: '/snapshots/{id}/retake',
      security: [{ bearer: [] }],
      request: {
        headers: RecordVersionHeaderSchema,
        params: IdParamSchema,
        body: body(RetakeInputSchema),
      },
      responses: {
        200: json(SnapshotDtoSchema, 'The month, frozen again'),
        ...ERRORS,
        422: json(ErrorDtoSchema, 'Something planned has no rate that day'),
      },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const input = c.req.valid('json');
      return editOnce(c, deps, {
        record: `snapshots/${id}`,
        read: async ({ repos }) => {
          const row = await repos.snapshots.findById(c.var.userId, id);
          return row && toSnapshotDto(row);
        },
        asks: { comment: input.comment ?? null },
        // It freezes the balances of the moment, and those may have changed too.
        runsAgain: true,
        run: (tx) => retakeSnapshot({ ...uc, ...tx })(c.var.userId, id, input),
      });
    },
  );
  return r;
}
