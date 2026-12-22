import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import {
  CloseMonthInputSchema,
  ErrorDtoSchema,
  IdempotencyKeyHeaderSchema,
  IdParamSchema,
  RetakeInputSchema,
  SnapshotDtoSchema,
} from '@magermoney/contracts';
import type { AppDeps, AppEnv } from '../../../app.js';
import { requireUser } from '../../../shared/auth/middleware.js';
import { createOnce } from '../../../shared/idempotency/http.js';
import { ERRORS, fail } from '../../accounts/http/routes.js';
import { closeMonth } from '../application/close.js';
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
      request: { params: IdParamSchema, body: body(RetakeInputSchema) },
      responses: {
        200: json(SnapshotDtoSchema, 'The month, frozen again'),
        ...ERRORS,
        422: json(ErrorDtoSchema, 'Something planned has no rate that day'),
      },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      return (await retakeSnapshot(uc)(c.var.userId, id, c.req.valid('json'))).match(
        (dto) => c.json(dto, 200),
        (e) => fail(c, e),
      );
    },
  );
  return r;
}
