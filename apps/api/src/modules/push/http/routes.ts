import { createHmac, timingSafeEqual } from 'node:crypto';
import { OpenAPIHono } from '@hono/zod-openapi';
import { PushRegistration, PushDevice } from '@magermoney/contracts/push';
import type { AppDeps, AppEnv } from '../../../app.js';
import { requireUser } from '../../../shared/auth/middleware.js';

// The queue can contain HTTP headers. It must never hold the reusable Vault secret.
function scheduled(deps: AppDeps, header: string | undefined) {
  const match = /^Bearer (\d{10})\.([a-f0-9]{64})$/.exec(header ?? '');
  if (!deps.pushCronSecret || !match) return false;
  if (Math.abs(Math.floor(deps.clock.now().getTime() / 1000) - Number(match[1])) > 300)
    return false;
  const expected = createHmac('sha256', deps.pushCronSecret)
    .update('POST /jobs/push ' + match[1])
    .digest();
  return timingSafeEqual(expected, Buffer.from(match[2]!, 'hex'));
}
export function pushRoutes(deps: AppDeps) {
  const r = new OpenAPIHono<AppEnv>();
  // Database errors may include a conflicting endpoint. Never forward the exception.
  r.onError((_e, c) => c.json({ code: 'PUSH_FAILED', message: 'Push unavailable' }, 503));
  for (const path of ['/push/*', '/jobs/push'])
    r.use(path, async (c, next) => {
      c.header('Cache-Control', 'no-store');
      if (!deps.push) return c.json({ code: 'NOT_CONFIGURED' }, 503);
      await next();
    });
  r.post('/jobs/push', async (c) => {
    if (!scheduled(deps, c.req.header('authorization'))) return c.json({}, 401);
    return c.json(await deps.push!.run(deps));
  });
  // A single-device cancellation capability also works after offline sign-out.
  r.post('/push/revoke', async (c) => {
    const data = PushDevice.safeParse(await c.req.json().catch(() => null));
    if (!data.success) return c.json({}, 400);
    return c.json({ previous: await deps.push!.revoke(data.data) });
  });
  r.use('/push/*', requireUser({ jwks: deps.jwks, secret: deps.jwtSecret }));
  r.post('/push/:action', async (c) => {
    const action = c.req.param('action');
    const input: unknown = await c.req.json().catch(() => null);
    const d = PushDevice.safeParse(input);
    if (!d.success) return c.json({}, 400);
    if (d.data.owner !== c.get('userId')) return c.json({}, 403);
    if (action === 'state') {
      const state = await deps.push!.state(d.data);
      return c.json({ ...state, scheduled: !!deps.pushCronSecret && state.scheduled });
    }
    if (action === 'test') {
      const ok = await deps.push!.test(d.data);
      return c.json({ ok }, ok === null ? 404 : ok ? 200 : 502);
    }
    if (action !== 'save') return c.json({}, 404);
    const saved = PushRegistration.safeParse(input);
    if (!saved.success) return c.json({}, 400);
    const row = await deps.push!.save(saved.data);
    return row ? c.json(row) : c.json({}, 409);
  });
  return r;
}
