import { randomUUID, randomBytes, createECDH } from 'node:crypto';
import { it, expect, afterAll, vi } from 'vitest';
import { createDb } from '../../src/shared/db/client.js';
import { pgRepos } from '../../src/shared/db/pg-unit-of-work.js';
import { createApp } from '../../src/app.js';
import { testDeps } from '../helpers/deps.js';
import { authed } from '../helpers/http.js';
import { FixedClock } from '@magermoney/domain';
import { reminder } from '../../src/modules/push/application/reminder.js';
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
    { ...generateVAPIDKeys(), subject: 'https://example.org', origin: 'https://example.org' },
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
  const job = async (delta = 0, wrong = false) => {
    const stamp = String(Math.floor(at.getTime() / 1000) + delta);
    const [row] =
      await sql`select encode(extensions.hmac(${'POST /jobs/push ' + stamp}::text,'only-push'::text,'sha256'),'hex') as signature`;
    return app.request('/jobs/push', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + stamp + '.' + (wrong ? '0'.repeat(64) : row!.signature),
      },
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
  expect((await job(0, true)).status).toBe(401);
  expect((await app.request('/push/revoke', { method: 'POST', body: '{' })).status).toBe(400);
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
  const wrong = { ...update, revoke: randomUUID() };
  expect(((await (await post('state', wrong)).json()) as { current: unknown }).current).toBeNull();
  expect((await post('save', wrong)).status).toBe(409);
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

it('bounds retries, protects replacement devices, verifies the heartbeat and evicts the oldest', async () => {
  const user = randomUUID();
  await sql`insert into auth.users(id) values (${user})`;
  try {
    await sql`insert into accounts(user_id,name,bank,country,currency,kind) values (${user},'One','Test','PT','EUR','bank_account')`;
    const device = () => ({
      owner: user,
      id: randomUUID(),
      revoke: randomUUID(),
      revision: null,
      preferences: {
        zone: 'UTC',
        hour: 10,
        balances: true,
        payday: true,
        expenses: false,
        details: false,
        locale: 'ru' as const,
      },
      endpoint: 'https://web.push.apple.com/' + randomUUID(),
      keys: {
        auth: randomBytes(16).toString('base64url'),
        p256dh: createECDH('prime256v1').generateKeys().toString('base64url'),
      },
    });
    const d = device();
    const status = vi.fn(async () => 201);
    const push = pushService(
      sql,
      { ...generateVAPIDKeys(), subject: 'https://example.org', origin: 'https://example.org' },
      status,
    );
    const at = new Date('2026-06-02T09:59Z');
    const reportError = vi.fn();
    const deps = testDeps({ clock: new FixedClock(at), repos: pgRepos(sql), push, reportError });
    const run = async (day: string) => {
      at.setTime(Date.parse('2026-06-' + day + 'Z'));
      return push.run(deps);
    };
    const row = await push.save(d);
    const active = async () => (await push.state(d)).scheduled;
    await sql`delete from push_schedule`;
    expect(await active()).toBe(false);
    await run('02T09:59');
    expect(await active()).toBe(true);
    for (const pushCronSecret of [undefined, 'only-push']) {
      const app = createApp(testDeps({ push, pushCronSecret }));
      const state = await authed(app, 'POST', '/push/state', d, user);
      expect(await state.json()).toMatchObject({ scheduled: !!pushCronSecret });
    }
    await sql`update push_schedule set completed_at=now()-interval '46 minutes'`;
    expect(await active()).toBe(false);
    await run('02T13:00');
    await run('02T23:45');
    expect(status).not.toHaveBeenCalled();
    status.mockResolvedValueOnce(500).mockResolvedValueOnce(429).mockResolvedValueOnce(503);
    await run('03T10:00');
    await run('03T10:09');
    expect(status).toHaveBeenCalledTimes(1);
    await run('03T10:10');
    expect(status).toHaveBeenCalledTimes(2);
    await run('03T10:20');
    await run('03T10:45');
    expect(status).toHaveBeenCalledTimes(3);
    expect(await reportError.mock.calls[0]![0]).toEqual({
      route: '/jobs/push',
      code: 'PROVIDER_FAILED',
      at: expect.any(Number),
      error: null,
    });
    status.mockResolvedValueOnce(502);
    expect(await run('04T12:30')).toEqual({ sent: 0, failed: 1 });
    expect(await run('04T12:45')).toEqual({ sent: 1, failed: 0 });
    const reads = vi.spyOn(deps.repos.incomeSources, 'list');
    await run('04T12:50');
    expect(reads).not.toHaveBeenCalled();
    status.mockRejectedValueOnce(new Error('timeout'));
    await run('11T10:00');
    await run('11T10:15');
    expect(status).toHaveBeenCalledTimes(6);
    await sql`update push_subscriptions set endpoint='https://invalid.example/path' where id=${d.id}`;
    await run('18T10:00');
    expect(status).toHaveBeenCalledTimes(6);
    const saved = await push.save({ ...d, revision: row!.revision });
    status.mockImplementationOnce(async () => {
      await push.save({ ...d, revision: saved!.revision, endpoint: device().endpoint });
      return 410;
    });
    await run('25T10:00');
    expect(status).toHaveBeenCalledTimes(7);
    expect((await push.state(d)).current).not.toBeNull();
    expect(await push.test(d)).toBe(true);
    expect(await push.test(d)).toBeNull();
    await Promise.all(Array.from({ length: 10 }, () => push.save(device())));
    expect((await push.state(d)).current).toBeNull();
    expect(await sql`select id from push_subscriptions where user_id=${user}`).toHaveLength(10);
  } finally {
    await sql`delete from auth.users where id=${user}`;
  }
});

it('marks a finished scan even when a broken device was its only failure', async () => {
  const user = randomUUID();
  await sql`insert into auth.users(id) values (${user})`;
  try {
    await sql`insert into push_subscriptions(id, user_id, endpoint, p256dh, auth, revoke_hash, preferences)
      values (gen_random_uuid(), ${user}, 'https://web.push.apple.com/broken', '', '', '',
      '{"zone":"Invalid/Zone","hour":10,"locale":"ru","expenses":true,"payday":true,"balances":true,"details":false}')`;
    await sql`delete from push_schedule`;
    const push = pushService(
      sql,
      { ...generateVAPIDKeys(), subject: 'https://example.org', origin: 'https://example.org' },
      async () => 500,
    );
    expect(await push.run(testDeps())).toEqual({ sent: 0, failed: 1 });
    expect(await sql`select completed_at from push_schedule`).toHaveLength(1);
  } finally {
    await sql`delete from auth.users where id=${user}`;
  }
});

it('asks for payday only when neither a cutoff nor a receipt covers today', async () => {
  const user = randomUUID();
  await sql`insert into auth.users(id) values (${user})`;
  try {
    const repos = pgRepos(sql);
    const deps = testDeps({ repos });
    const today = '2026-03-15';
    const source = await repos.incomeSources.insert(user, {
      name: 'Field',
      currency: 'EUR',
      grossAmount: '500',
      taxRate: '0',
      commissionRate: '0',
      payDays: [15],
      activeFrom: '2026-01-01',
      activeTo: null,
      isPrimary: true,
      defaultAccountId: null,
    });
    const read = () =>
      reminder(
        deps,
        user,
        {
          locale: 'ru',
          hour: 10,
          zone: 'UTC',
          payday: true,
          expenses: false,
          balances: false,
          details: false,
        },
        today,
        null,
      );
    const path = '/plan/income/' + source.id + '?record=1';
    expect((await read())?.path).toBe(path);
    await repos.incomeSources.update(user, source.id, { ...source, paidThrough: today });
    expect(await read()).toBeNull();
    await repos.incomeSources.update(user, source.id, { ...source, paidThrough: null });
    expect((await read())?.path).toBe(path);
    await repos.inflows.insert(user, {
      incomeSourceId: source.id,
      accountId: null,
      amount: '500',
      currency: 'EUR',
      receivedOn: today,
      creditedAmount: null,
      realisedRateToUsd: null,
      note: null,
    });
    expect(await read()).toBeNull();
  } finally {
    await sql`delete from auth.users where id=${user}`;
  }
});
