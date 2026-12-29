import { randomUUID, randomBytes, createECDH } from 'node:crypto';
import { it, expect, afterAll } from 'vitest';
import { createDb } from '../../src/shared/db/client.js';
import { pgRepos } from '../../src/shared/db/pg-unit-of-work.js';
import { createApp } from '../../src/app.js';
import { testDeps } from '../helpers/deps.js';
import { authed } from '../helpers/http.js';
import { FixedClock } from '@magermoney/domain';
import { pushService } from '../../src/modules/push/infrastructure/service.js';
import { generateVAPIDKeys } from 'web-push';

const sql = createDb(process.env.DATABASE_URL!);
const a = randomUUID(),
  b = randomUUID();
afterAll(async () => {
  await sql`delete from auth.users where id in (${a},${b})`;
  await sql.end();
});
it('isolates owners, claims once across jobs, guards revisions and prunes dead endpoints', async () => {
  await sql`insert into auth.users(id) values (${a}),(${b})`;
  await sql`insert into accounts(user_id,name,bank,country,currency,kind) values (${a},'One','Test','PT','EUR','bank_account'),(${b},'Two','Test','PT','EUR','bank_account')`;
  const at = new Date('2026-03-29T09:00Z');
  const calls: string[] = [];
  let status = 201;
  const push = pushService(
    sql,
    { ...generateVAPIDKeys(), subject: 'mailto:test@example.org', origin: 'https://example.org' },
    async (endpoint) => {
      calls.push(endpoint);
      if (endpoint.endsWith('first')) throw new Error('one failed');
      return status;
    },
  );
  const app = createApp(
    testDeps({ clock: new FixedClock(at), repos: pgRepos(sql), pushCronSecret: 'only-push', push }),
  );
  const post = (path: string, data: object, user = a) =>
    authed(app, 'POST', '/push/' + path, data, user);
  const job = async (delta = 0) => {
    const stamp = String(Math.floor(at.getTime() / 1000) + delta);
    const [row] =
      await sql`select encode(extensions.hmac(${'POST /jobs/push ' + stamp}::text,'only-push'::text,'sha256'),'hex') as signature`;
    return app.request('/jobs/push', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + stamp + '.' + row!.signature },
    });
  };
  const device = (owner: string, tag: string) => ({
    id: randomUUID(),
    owner,
    revoke: randomUUID(),
    revision: null,
    preferences: {
      zone: 'Europe/Lisbon',
      hour: 10,
      balances: true,
      payday: true,
      expenses: true,
      details: false,
      locale: 'ru',
    },
    endpoint: 'https://web.push.apple.com/' + tag,
    keys: {
      auth: randomBytes(16).toString('base64url'),
      p256dh: createECDH('prime256v1').generateKeys().toString('base64url'),
    },
  });
  const first = device(a, 'first'),
    second = device(b, 'second');
  expect((await app.request('/jobs/push', { method: 'POST' })).status).toBe(401);
  expect(
    (await app.request('/jobs/push', { method: 'POST', headers: { authorization: 'Bearer cron' } }))
      .status,
  ).toBe(401);
  expect((await job(-301)).status).toBe(401);
  expect((await job(301)).status).toBe(401);
  expect((await post('save', first)).status).toBe(200);
  expect((await post('save', second, b)).status).toBe(200);
  expect((await post('save', first, b)).status).toBe(403);
  expect((await post('test', { ...first, owner: b }, b)).status).toBe(404);
  await post('revoke', { ...first, revoke: randomUUID() }, b);
  await sql.begin(async (tx) => {
    await tx`set local role authenticated`;
    await tx`select set_config('request.jwt.claim.sub',${a},true)`;
    expect(await tx`select id from push_subscriptions`).toEqual([{ id: first.id }]);
    expect((await tx`delete from push_subscriptions where user_id=${b}`).count).toBe(0);
  });
  const config = (await (await post('state', first)).json()) as { current: { revision: string } };
  const update = { ...first, revision: config.current.revision };
  expect((await post('save', update)).status).toBe(200);
  expect((await post('save', update)).status).toBe(409);
  expect((await Promise.all([job(), job()])).map((r) => r.status)).toEqual([200, 200]);
  expect(calls.sort()).toEqual([first.endpoint, second.endpoint]);
  at.setUTCDate(30);
  await job();
  expect(calls).toHaveLength(2);
  at.setUTCMonth(3, 5);
  status = 410;
  await job();
  expect(calls).toHaveLength(4);
  expect(await sql`select id from push_subscriptions where user_id in (${a},${b})`).toEqual([
    { id: first.id },
  ]);
  const cancelled = await app.request('/push/revoke', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(first),
  });
  expect(cancelled.status).toBe(200);
  const { previous } = (await cancelled.json()) as { previous: unknown };
  expect(previous).toEqual({ day: '2026-04-05', balances: '2026-04-05' });
  expect(await sql`select id from push_subscriptions where user_id=${a}`).toHaveLength(0);
  const again = device(a, 'again');
  expect((await post('save', { ...again, previous })).status).toBe(200);
  await job();
  expect(calls).toHaveLength(4);
  at.setUTCDate(6);
  await job();
  expect(calls).toHaveLength(4);
  status = 404;
  expect((await post('test', again)).status).toBe(502);
  expect(await sql`select id from push_subscriptions where user_id=${a}`).toHaveLength(0);
});
