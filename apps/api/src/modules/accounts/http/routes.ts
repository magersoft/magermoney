import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import {
  AccountDtoSchema,
  BalanceEntryDtoSchema,
  CreateAccountInputSchema,
  CursorQuerySchema,
  ErrorDtoSchema,
  IdempotencyKeyHeaderSchema,
  IdParamSchema,
  RecordBalanceInputSchema,
  ReorderAccountsInputSchema,
  UpdateAccountInputSchema,
  UpdateBalanceInputSchema,
  RecordVersionHeaderSchema,
} from '@magermoney/contracts';
import type { Context } from 'hono';
import type { AppDeps, AppEnv } from '../../../app.js';
import { requireUser } from '../../../shared/auth/middleware.js';
import { deleteOnce, editOnce } from '../../../shared/edits/edit-once.js';
import { toHttpError, type AppError } from '../../../shared/errors/http.js';
import { createOnce, ONCE_ERRORS } from '../../../shared/idempotency/http.js';
import { setAccountArchived } from '../application/archive-account.js';
import { createAccount, type AccountDeps } from '../application/create-account.js';
import { toAccountDto, toBalanceDto } from '../application/dto.js';
import { deleteAccount } from '../application/delete-account.js';
import { deleteBalance } from '../application/delete-balance.js';
import { editBalance } from '../application/edit-balance.js';
import { listAccounts } from '../application/list-accounts.js';
import { listBalances } from '../application/list-balances.js';
import { recordBalance } from '../application/record-balance.js';
import { reorderAccounts } from '../application/reorder-accounts.js';
import { updateAccount } from '../application/update-account.js';

const errorContent = { content: { 'application/json': { schema: ErrorDtoSchema } } };
export const ERRORS = {
  400: { description: 'Bad request', ...errorContent },
  401: { description: 'Unauthorized', ...errorContent },
  404: { description: 'Not found', ...errorContent },
  409: { description: 'Conflict', ...errorContent },
};
const json = (schema: z.ZodTypeAny, description: string) => ({
  description,
  content: { 'application/json': { schema } },
});

/** One place turns a use-case error into a response; the status is narrowed for hono's typed responses. */
export function fail(c: Context<AppEnv>, e: AppError) {
  const h = toHttpError(e);
  return c.json(h.body, h.status as 400);
}

export function accountRoutes(deps: AppDeps) {
  const r = new OpenAPIHono<AppEnv>();
  const uc: AccountDeps = {
    uow: deps.uow,
    repos: deps.repos,
    registry: deps.registry,
    clock: deps.clock,
  };
  r.use('/accounts', requireUser({ jwks: deps.jwks, secret: deps.jwtSecret }));
  r.use('/accounts/*', requireUser({ jwks: deps.jwks, secret: deps.jwtSecret }));
  r.use('/balances/*', requireUser({ jwks: deps.jwks, secret: deps.jwtSecret }));

  r.openapi(
    createRoute({
      method: 'get',
      path: '/accounts',
      security: [{ bearer: [] }],
      responses: {
        200: json(z.array(AccountDtoSchema), 'Accounts with their latest balance'),
        ...ERRORS,
      },
    }),
    async (c) => c.json(await listAccounts(deps.repos)(c.var.userId), 200),
  );

  r.openapi(
    createRoute({
      method: 'post',
      path: '/accounts',
      security: [{ bearer: [] }],
      request: {
        headers: IdempotencyKeyHeaderSchema,
        body: { content: { 'application/json': { schema: CreateAccountInputSchema } } },
      },
      responses: { 201: json(AccountDtoSchema, 'Created'), ...ERRORS, ...ONCE_ERRORS },
    }),
    async (c) => {
      const input = c.req.valid('json');
      return createOnce(c, deps, input, (tx) =>
        createAccount({ ...uc, ...tx })(c.var.userId, input),
      );
    },
  );

  // Registered before `/accounts/:id` so "order" is never read as an id.
  r.openapi(
    createRoute({
      method: 'patch',
      path: '/accounts/order',
      security: [{ bearer: [] }],
      request: {
        body: { content: { 'application/json': { schema: ReorderAccountsInputSchema } } },
      },
      responses: { 204: { description: 'Reordered' }, ...ERRORS },
    }),
    async (c) =>
      (await reorderAccounts(uc)(c.var.userId, c.req.valid('json').ids)).match(
        () => c.body(null, 204),
        (e) => fail(c, e),
      ),
  );

  r.openapi(
    createRoute({
      method: 'patch',
      path: '/accounts/{id}',
      security: [{ bearer: [] }],
      request: {
        headers: RecordVersionHeaderSchema,
        params: IdParamSchema,
        body: { content: { 'application/json': { schema: UpdateAccountInputSchema } } },
      },
      responses: { 200: json(AccountDtoSchema, 'Updated'), ...ERRORS },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const input = c.req.valid('json');
      return editOnce(c, deps, {
        record: `accounts/${id}`,
        read: async ({ repos }) => {
          const row = await repos.accounts.findById(c.var.userId, id);
          return row && toAccountDto(row);
        },
        asks: input,
        run: (tx) => updateAccount({ ...uc, ...tx })(c.var.userId, id, input),
      });
    },
  );

  for (const [action, archived] of [
    ['archive', true],
    ['unarchive', false],
  ] as const) {
    r.openapi(
      createRoute({
        method: 'post',
        path: `/accounts/{id}/${action}`,
        security: [{ bearer: [] }],
        request: { headers: RecordVersionHeaderSchema, params: IdParamSchema },
        responses: { 200: json(AccountDtoSchema, action), ...ERRORS },
      }),
      async (c) => {
        const { id } = c.req.valid('param');
        return editOnce(c, deps, {
          record: `accounts/${id}`,
          read: async ({ repos }) => {
            const row = await repos.accounts.findById(c.var.userId, id);
            return row && toAccountDto(row);
          },
          asks: { archivedAt: archived ? 'now' : null },
          run: (tx) => setAccountArchived({ ...uc, ...tx })(c.var.userId, id, archived),
        });
      },
    );
  }

  r.openapi(
    createRoute({
      method: 'delete',
      path: '/accounts/{id}',
      security: [{ bearer: [] }],
      request: { headers: RecordVersionHeaderSchema, params: IdParamSchema },
      responses: { 204: { description: 'Deleted' }, ...ERRORS },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      return deleteOnce(c, deps, {
        record: `accounts/${id}`,
        read: async ({ repos }) => {
          // A balance is written behind this lock, so none comes between the look and the deletion.
          const [row] = await repos.accounts.lock(c.var.userId, [id]);
          return row ? toAccountDto(row) : null;
        },
        run: (tx) => deleteAccount({ ...uc, ...tx })(c.var.userId, id),
      });
    },
  );

  r.openapi(
    createRoute({
      method: 'get',
      path: '/accounts/{id}/balances',
      security: [{ bearer: [] }],
      request: { params: IdParamSchema, query: CursorQuerySchema },
      responses: { 200: json(z.array(BalanceEntryDtoSchema), 'Newest first'), ...ERRORS },
    }),
    async (c) =>
      (await listBalances(uc)(c.var.userId, c.req.valid('param').id, c.req.valid('query'))).match(
        (rows) => c.json(rows, 200),
        (e) => fail(c, e),
      ),
  );
  r.openapi(
    createRoute({
      method: 'post',
      path: '/accounts/{id}/balances',
      security: [{ bearer: [] }],
      request: {
        params: IdParamSchema,
        headers: IdempotencyKeyHeaderSchema,
        body: { content: { 'application/json': { schema: RecordBalanceInputSchema } } },
      },
      responses: { 201: json(BalanceEntryDtoSchema, 'Recorded'), ...ERRORS, ...ONCE_ERRORS },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const input = c.req.valid('json');
      return createOnce(c, deps, input, (tx) =>
        recordBalance({ ...uc, ...tx })(c.var.userId, id, input),
      );
    },
  );
  r.openapi(
    createRoute({
      method: 'patch',
      path: '/balances/{id}',
      security: [{ bearer: [] }],
      request: {
        headers: RecordVersionHeaderSchema,
        params: IdParamSchema,
        body: { content: { 'application/json': { schema: UpdateBalanceInputSchema } } },
      },
      responses: { 200: json(BalanceEntryDtoSchema, 'Updated'), ...ERRORS },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const input = c.req.valid('json');
      return editOnce(c, deps, {
        record: `balances/${id}`,
        read: async ({ repos }) => {
          const row = await repos.balances.findById(c.var.userId, id);
          return row && toBalanceDto(row);
        },
        asks: input,
        run: (tx) => editBalance({ ...uc, ...tx })(c.var.userId, id, input),
      });
    },
  );
  r.openapi(
    createRoute({
      method: 'delete',
      path: '/balances/{id}',
      security: [{ bearer: [] }],
      request: { headers: RecordVersionHeaderSchema, params: IdParamSchema },
      responses: { 204: { description: 'Deleted' }, ...ERRORS },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      return deleteOnce(c, deps, {
        record: `balances/${id}`,
        read: async ({ repos }) => {
          const row = await repos.balances.findById(c.var.userId, id);
          return row && toBalanceDto(row);
        },
        run: (tx) => deleteBalance({ ...uc, ...tx })(c.var.userId, id),
      });
    },
  );

  return r;
}
