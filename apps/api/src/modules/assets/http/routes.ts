import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import {
  AssetDtoSchema,
  AssetInputSchema,
  IdempotencyKeyHeaderSchema,
  IdParamSchema,
  UpdateAssetInputSchema,
  UpdateValuationInputSchema,
  ValuationDtoSchema,
  ValuationInputSchema,
  RecordVersionHeaderSchema,
} from '@magermoney/contracts';
import type { AppDeps, AppEnv } from '../../../app.js';
import { requireUser } from '../../../shared/auth/middleware.js';
import { deleteOnce, editOnce } from '../../../shared/edits/edit-once.js';
import { createOnce, ONCE_ERRORS } from '../../../shared/idempotency/http.js';
import { ERRORS, fail } from '../../accounts/http/routes.js';
import {
  createAsset,
  deleteAsset,
  listAssets,
  updateAsset,
  type AssetDeps,
} from '../application/assets.js';
import { toAssetDto, toValuationDto } from '../application/dto.js';
import {
  addValuation,
  deleteValuation,
  listValuations,
  updateValuation,
  type ValuationDeps,
} from '../application/valuations.js';

const json = (schema: z.ZodTypeAny, description: string) => ({
  description,
  content: { 'application/json': { schema } },
});
const body = <S extends z.ZodTypeAny>(schema: S) => ({
  content: { 'application/json': { schema } },
});
const AssetIdParamSchema = z.object({ assetId: z.uuid() });

export function assetRoutes(deps: AppDeps) {
  const r = new OpenAPIHono<AppEnv>();
  const uc: AssetDeps = { uow: deps.uow, repos: deps.repos, registry: deps.registry };
  const vc: ValuationDeps = { uow: deps.uow, repos: deps.repos, clock: deps.clock };
  const guard = requireUser({ jwks: deps.jwks, secret: deps.jwtSecret });
  r.use('/assets', guard);
  r.use('/assets/*', guard);
  r.use('/valuations/*', guard);

  r.openapi(
    createRoute({
      method: 'get',
      path: '/assets',
      security: [{ bearer: [] }],
      responses: { 200: json(z.array(AssetDtoSchema), 'Including archived assets'), ...ERRORS },
    }),
    async (c) => c.json(await listAssets(uc)(c.var.userId), 200),
  );
  r.openapi(
    createRoute({
      method: 'post',
      path: '/assets',
      security: [{ bearer: [] }],
      request: { headers: IdempotencyKeyHeaderSchema, body: body(AssetInputSchema) },
      responses: { 201: json(AssetDtoSchema, 'Created'), ...ERRORS, ...ONCE_ERRORS },
    }),
    async (c) => {
      const input = c.req.valid('json');
      return createOnce(c, deps, input, (tx) => createAsset({ ...uc, ...tx })(c.var.userId, input));
    },
  );
  r.openapi(
    createRoute({
      method: 'patch',
      path: '/assets/{id}',
      security: [{ bearer: [] }],
      request: {
        headers: RecordVersionHeaderSchema,
        params: IdParamSchema,
        body: body(UpdateAssetInputSchema),
      },
      responses: { 200: json(AssetDtoSchema, 'Updated'), ...ERRORS },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const input = c.req.valid('json');
      return editOnce(c, deps, {
        record: `assets/${id}`,
        read: async ({ repos }) => {
          const row = await repos.assets.lock(c.var.userId, id);
          return row && toAssetDto(row);
        },
        asks: input,
        run: (tx) => updateAsset({ ...uc, ...tx })(c.var.userId, id, input),
      });
    },
  );
  r.openapi(
    createRoute({
      method: 'delete',
      path: '/assets/{id}',
      security: [{ bearer: [] }],
      request: { headers: RecordVersionHeaderSchema, params: IdParamSchema },
      responses: { 204: { description: 'Deleted, with its valuations' }, ...ERRORS },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      return deleteOnce(c, deps, {
        record: `assets/${id}`,
        read: async ({ repos }) => {
          const row = await repos.assets.lock(c.var.userId, id);
          return row && toAssetDto(row);
        },
        run: (tx) => deleteAsset({ ...uc, ...tx })(c.var.userId, id),
      });
    },
  );

  r.openapi(
    createRoute({
      method: 'get',
      path: '/assets/{assetId}/valuations',
      security: [{ bearer: [] }],
      request: { params: AssetIdParamSchema },
      responses: { 200: json(z.array(ValuationDtoSchema), 'Newest first'), ...ERRORS },
    }),
    async (c) =>
      (await listValuations(vc)(c.var.userId, c.req.valid('param').assetId)).match(
        (dtos) => c.json(dtos, 200),
        (e) => fail(c, e),
      ),
  );
  r.openapi(
    createRoute({
      method: 'post',
      path: '/assets/{assetId}/valuations',
      security: [{ bearer: [] }],
      request: {
        params: AssetIdParamSchema,
        headers: IdempotencyKeyHeaderSchema,
        body: body(ValuationInputSchema),
      },
      responses: { 201: json(ValuationDtoSchema, 'Recorded'), ...ERRORS, ...ONCE_ERRORS },
    }),
    async (c) => {
      const { assetId } = c.req.valid('param');
      const input = c.req.valid('json');
      return createOnce(c, deps, input, (tx) =>
        addValuation({ ...vc, ...tx })(c.var.userId, assetId, input),
      );
    },
  );
  r.openapi(
    createRoute({
      method: 'patch',
      path: '/valuations/{id}',
      security: [{ bearer: [] }],
      request: {
        headers: RecordVersionHeaderSchema,
        params: IdParamSchema,
        body: body(UpdateValuationInputSchema),
      },
      responses: { 200: json(ValuationDtoSchema, 'Updated'), ...ERRORS },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const input = c.req.valid('json');
      return editOnce(c, deps, {
        record: `valuations/${id}`,
        read: async ({ repos }) => {
          const row = await repos.valuations.findById(c.var.userId, id);
          return row && toValuationDto(row);
        },
        asks: input,
        run: (tx) => updateValuation({ ...vc, ...tx })(c.var.userId, id, input),
      });
    },
  );
  r.openapi(
    createRoute({
      method: 'delete',
      path: '/valuations/{id}',
      security: [{ bearer: [] }],
      request: { headers: RecordVersionHeaderSchema, params: IdParamSchema },
      responses: { 204: { description: 'Deleted' }, ...ERRORS },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      return deleteOnce(c, deps, {
        record: `valuations/${id}`,
        read: async ({ repos }) => {
          const row = await repos.valuations.findById(c.var.userId, id);
          return row && toValuationDto(row);
        },
        run: (tx) => deleteValuation({ ...vc, ...tx })(c.var.userId, id),
      });
    },
  );
  return r;
}
