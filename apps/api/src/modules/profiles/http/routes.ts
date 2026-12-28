import { OpenAPIHono, createRoute } from '@hono/zod-openapi';
import {
  ErrorDtoSchema,
  OnboardingInputSchema,
  OnboardingDtoSchema,
  ProfileDtoSchema,
  UpdateProfileInputSchema,
  RecordVersionHeaderSchema,
} from '@magermoney/contracts';
import type { AppDeps, AppEnv } from '../../../app.js';
import { requireUser } from '../../../shared/auth/middleware.js';
import { editOnce } from '../../../shared/edits/edit-once.js';
import { toHttpError } from '../../../shared/errors/http.js';
import { onboarding } from '../application/onboarding.js';
import { getProfile } from '../application/get-profile.js';
import { updateProfile } from '../application/update-profile.js';

const errors = {
  400: { description: 'Bad request', content: { 'application/json': { schema: ErrorDtoSchema } } },
  401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorDtoSchema } } },
  404: { description: 'Not found', content: { 'application/json': { schema: ErrorDtoSchema } } },
};

export function profileRoutes(deps: AppDeps) {
  const r = new OpenAPIHono<AppEnv>();
  r.use('/onboarding', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });
  r.use('*', requireUser({ jwks: deps.jwks, secret: deps.jwtSecret }));
  r.openapi(
    createRoute({
      method: 'get',
      path: '/',
      security: [{ bearer: [] }],
      responses: {
        200: {
          description: 'Profile',
          content: { 'application/json': { schema: ProfileDtoSchema } },
        },
        ...errors,
      },
    }),
    async (c) => {
      const res = await getProfile(deps.profiles)(c.var.userId);
      return res.match(
        (p) => c.json(p, 200),
        (e) => {
          const h = toHttpError(e);
          return c.json(h.body, h.status as 404);
        },
      );
    },
  );
  r.openapi(
    createRoute({
      method: 'patch',
      path: '/',
      security: [{ bearer: [] }],
      request: {
        headers: RecordVersionHeaderSchema,
        body: { content: { 'application/json': { schema: UpdateProfileInputSchema } } },
      },
      responses: {
        200: {
          description: 'Updated',
          content: { 'application/json': { schema: ProfileDtoSchema } },
        },
        ...errors,
      },
    }),
    async (c) => {
      const input = c.req.valid('json');
      return editOnce(c, deps, {
        record: 'profile',
        read: ({ repos }) => repos.profiles.findById(c.var.userId),
        asks: input,
        run: ({ repos }) =>
          updateProfile(repos.profiles, deps.registry, repos.userCurrencies)(c.var.userId, input),
      });
    },
  );
  r.openapi(
    createRoute({
      method: 'post',
      path: '/onboarding',
      security: [{ bearer: [] }],
      request: {
        body: {
          required: true,
          content: { 'application/json': { schema: OnboardingInputSchema } },
        },
      },
      responses: {
        200: {
          description: 'First-use invitation or recorded completion',
          content: { 'application/json': { schema: OnboardingDtoSchema } },
        },
        ...errors,
      },
    }),
    async (c) => {
      const res = await onboarding(deps)(c.var.userId, c.req.valid('json'));
      return res.match(
        (result) => c.json(result, 200),
        (e) => c.json(toHttpError(e).body, 404),
      );
    },
  );
  return r;
}
