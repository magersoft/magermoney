import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import {
  GoalDtoSchema,
  GoalInputSchema,
  IdempotencyKeyHeaderSchema,
  IdParamSchema,
  UpdateGoalInputSchema,
  RecordVersionHeaderSchema,
} from '@magermoney/contracts';
import type { AppDeps, AppEnv } from '../../../app.js';
import { requireUser } from '../../../shared/auth/middleware.js';
import { deleteOnce, editOnce } from '../../../shared/edits/edit-once.js';
import { createOnce, ONCE_ERRORS } from '../../../shared/idempotency/http.js';
import { ERRORS, fail } from '../../accounts/http/routes.js';
import { toGoalDto } from '../application/dto.js';
import {
  createGoal,
  deleteGoal,
  getGoal,
  listGoals,
  updateGoal,
  type GoalDeps,
} from '../application/goals.js';

const json = (schema: z.ZodTypeAny, description: string) => ({
  description,
  content: { 'application/json': { schema } },
});
const body = <S extends z.ZodTypeAny>(schema: S) => ({
  content: { 'application/json': { schema } },
});

export function goalRoutes(deps: AppDeps) {
  const r = new OpenAPIHono<AppEnv>();
  const uc: GoalDeps = {
    repos: deps.repos,
    registry: deps.registry,
    clock: deps.clock,
    uow: deps.uow,
  };
  const guard = requireUser({ jwks: deps.jwks, secret: deps.jwtSecret });
  r.use('/goals', guard);
  r.use('/goals/*', guard);

  r.openapi(
    createRoute({
      method: 'get',
      path: '/goals',
      security: [{ bearer: [] }],
      responses: { 200: json(z.array(GoalDtoSchema), 'Including archived goals'), ...ERRORS },
    }),
    async (c) => c.json(await listGoals(uc)(c.var.userId), 200),
  );
  r.openapi(
    createRoute({
      method: 'get',
      path: '/goals/{id}',
      security: [{ bearer: [] }],
      request: { params: IdParamSchema },
      responses: { 200: json(GoalDtoSchema, 'One goal'), ...ERRORS },
    }),
    async (c) =>
      (await getGoal(uc)(c.var.userId, c.req.valid('param').id)).match(
        (dto) => c.json(dto, 200),
        (e) => fail(c, e),
      ),
  );
  r.openapi(
    createRoute({
      method: 'post',
      path: '/goals',
      security: [{ bearer: [] }],
      request: { headers: IdempotencyKeyHeaderSchema, body: body(GoalInputSchema) },
      responses: { 201: json(GoalDtoSchema, 'Created'), ...ERRORS, ...ONCE_ERRORS },
    }),
    async (c) => {
      const input = c.req.valid('json');
      return createOnce(c, deps, input, (tx) => createGoal({ ...uc, ...tx })(c.var.userId, input));
    },
  );
  r.openapi(
    createRoute({
      method: 'patch',
      path: '/goals/{id}',
      security: [{ bearer: [] }],
      request: {
        headers: RecordVersionHeaderSchema,
        params: IdParamSchema,
        body: body(UpdateGoalInputSchema),
      },
      responses: { 200: json(GoalDtoSchema, 'Updated'), ...ERRORS },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const input = c.req.valid('json');
      /* What they were told is no field of the goal, and a repeat is known by the fields. */
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { releases: _named, ...asks } = input;
      return editOnce(c, deps, {
        record: `goals/${id}`,
        read: async ({ repos }) => {
          const row = await repos.goals.findById(c.var.userId, id);
          return row && toGoalDto(row);
        },
        asks,
        run: (tx) => updateGoal({ ...uc, ...tx })(c.var.userId, id, input),
      });
    },
  );
  r.openapi(
    createRoute({
      method: 'delete',
      path: '/goals/{id}',
      security: [{ bearer: [] }],
      request: { headers: RecordVersionHeaderSchema, params: IdParamSchema },
      responses: { 204: { description: 'Deleted' }, ...ERRORS },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      return deleteOnce(c, deps, {
        record: `goals/${id}`,
        read: async ({ repos }) => {
          const row = await repos.goals.findById(c.var.userId, id);
          return row && toGoalDto(row);
        },
        run: (tx) => deleteGoal({ ...uc, ...tx })(c.var.userId, id),
      });
    },
  );
  return r;
}
