import { describe, expect, it } from 'vitest';
import { CurrencyRegistry, SystemClock } from '@magermoney/domain';
import type { Repos } from '../../src/app.js';
import { createApp } from '../../src/app.js';
import { createTransfer } from '../../src/modules/transfers/application/create-transfer.js';
import { pgRepos, pgUnitOfWork } from '../../src/shared/db/pg-unit-of-work.js';
import type { UnitOfWork } from '../../src/shared/db/unit-of-work.js';
import { fingerprint, once } from '../../src/shared/idempotency/once.js';
import { testDeps } from '../helpers/deps.js';
import { authed, SECRET } from '../helpers/http.js';
import { newUser, sql, usd } from './helpers.js';

const registry = CurrencyRegistry.sample();
const clock = new SystemClock();
const repos = pgRepos(sql);

/** The real app, on the real database: what a phone talks to. */
const app = createApp(
  testDeps({ jwtSecret: SECRET, registry, clock, repos, uow: pgUnitOfWork(sql) }),
);

const funded = async (uid: string) => {
  const from = await repos.accounts.create(uid, usd('from'), {
    amount: '100',
    recordedAt: '2026-09-01T00:00:00.000Z',
  });
  const to = await repos.accounts.create(uid, usd('to'));
  return { from, to };
};

const rows = async (table: 'transfers' | 'balance_entries' | 'inflows', uid: string) =>
  Number(
    (
      await sql<
        { n: string }[]
      >`select count(*)::text as n from ${sql(table)} where user_id = ${uid}`
    )[0]!.n,
  );

const keysOf = async (uid: string) =>
  sql<{ key: string }[]>`select key from idempotency_keys where user_id = ${uid}`;

describe('a create whose answer was lost, repeated with the same key', () => {
  it('writes one transfer, one entry per side, and answers the repeat with the first response', async () => {
    const uid = await newUser('task035');
    const { from, to } = await funded(uid);
    const key = crypto.randomUUID();
    const body = { fromAccountId: from.id, toAccountId: to.id, amountSent: '70' };
    const post = () => authed(app, 'POST', '/transfers', body, uid, { 'idempotency-key': key });

    // The server commits; the phone never hears back and sends it again.
    const lost = await post();
    const repeat = await post();

    expect(lost.status).toBe(201);
    expect(repeat.status).toBe(201);
    expect(repeat.headers.get('idempotent-replayed')).toBe('true');
    // Read only now, to compare: the stored answer survives jsonb unchanged.
    expect(await repeat.json()).toEqual(await lost.json());
    expect(await rows('transfers', uid)).toBe(1);
    // The opening balance of `from`, and one entry per side of the single transfer.
    expect(await rows('balance_entries', uid)).toBe(3);
    expect((await repos.accounts.findById(uid, from.id))?.balance).toBe('30');
  });

  it('records one balance entry', async () => {
    const uid = await newUser('task035');
    const { to } = await funded(uid);
    const key = crypto.randomUUID();
    const post = () =>
      authed(app, 'POST', `/accounts/${to.id}/balances`, { amount: '12.50' }, uid, {
        'idempotency-key': key,
      });

    const lost = await post();
    const repeat = await post();

    expect(await repeat.json()).toEqual(await lost.json());
    expect(await rows('balance_entries', uid)).toBe(2);
  });

  it('records one inflow and credits it once', async () => {
    const uid = await newUser('task035');
    const { to } = await funded(uid);
    const source = (await (
      await authed(
        app,
        'POST',
        '/income-sources',
        { name: 'Salary', grossAmount: '1000', currency: 'USD', activeFrom: '2026-01-01' },
        uid,
      )
    ).json()) as { id: string };
    const key = crypto.randomUUID();
    const body = { incomeSourceId: source.id, amount: '500', accountId: to.id };
    const post = () => authed(app, 'POST', '/inflows', body, uid, { 'idempotency-key': key });

    const lost = await post();
    const repeat = await post();

    expect(await repeat.json()).toEqual(await lost.json());
    expect(await rows('inflows', uid)).toBe(1);
    expect((await repos.accounts.findById(uid, to.id))?.balance).toBe('500');
  });

  it('keeps no key for a create that was refused', async () => {
    const uid = await newUser('task035');
    const { from, to } = await funded(uid);
    const res = await authed(
      app,
      'POST',
      '/transfers',
      { fromAccountId: from.id, toAccountId: to.id, amountSent: '7000' },
      uid,
      { 'idempotency-key': crypto.randomUUID() },
    );

    expect(res.status).toBe(400);
    expect(await keysOf(uid)).toEqual([]);
    expect(await rows('transfers', uid)).toBe(0);
  });
});

/** Repositories whose transfer insert waits for the gate, and says when it got there. */
const gatedTransfers = (r: Repos, reached: () => void, gate: Promise<void>): Repos => ({
  ...r,
  transfers: new Proxy(r.transfers, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target) as unknown;
      if (prop === 'insert')
        return async (...args: unknown[]) => {
          reached();
          await gate;
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      return typeof value === 'function' ? (value as () => unknown).bind(target) : value;
    },
  }),
});

describe('a repeat that arrives while the first request is still writing', () => {
  it('waits for the first to commit and gets its answer, instead of writing again', async () => {
    const uid = await newUser('task035');
    const { from, to } = await funded(uid);
    const input = { fromAccountId: from.id, toAccountId: to.id, amountSent: '70' };
    const req = {
      userId: uid,
      key: crypto.randomUUID(),
      fingerprint: fingerprint('POST', '/transfers', input),
    };

    let reached = () => {};
    const atGate = new Promise<void>((resolve) => {
      reached = resolve;
    });
    let openGate = () => {};
    const gate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    const gatedUow: UnitOfWork<Repos> = (fn) =>
      pgUnitOfWork(sql)((r) => fn(gatedTransfers(r, reached, gate)));
    const run = (tx: { uow: UnitOfWork<Repos>; repos: Repos }) =>
      createTransfer({ registry, clock, ...tx })(uid, input);

    // The first request holds its key, its account locks, and stops right before writing.
    const first = once({ uow: gatedUow, repos, clock }, req, 201, run);
    await atGate;
    const repeat = once({ uow: pgUnitOfWork(sql), repos, clock }, req, 201, run);
    // Long enough for the repeat to have written if it could; it cannot, it waits on the key.
    await new Promise((r) => setTimeout(r, 300));
    expect(await rows('transfers', uid)).toBe(0);
    openGate();

    const [a, b] = await Promise.all([first, repeat]);
    expect(a.kind).toBe('ran');
    expect(b.kind).toBe('replayed');
    if (a.kind !== 'ran' || b.kind !== 'replayed') return;
    expect(b.response.body).toEqual(JSON.parse(JSON.stringify(a.result._unsafeUnwrap())));
    expect(await rows('transfers', uid)).toBe(1);
    expect((await repos.accounts.findById(uid, from.id))?.balance).toBe('30');
  });
});

describe('the thirty days a key is kept', () => {
  it("forgets this person's expired keys on their next create, and leaves everyone else's", async () => {
    const uid = await newUser('task035');
    const other = await newUser('task035');
    const old = '2026-01-01T00:00:00.000Z';
    await repos.idempotency.claim(uid, crypto.randomUUID(), 'x', old);
    await repos.idempotency.claim(other, crypto.randomUUID(), 'x', old);
    const recent = crypto.randomUUID();
    await repos.idempotency.claim(uid, recent, 'x', clock.now().toISOString());
    const { to } = await funded(uid);

    await authed(app, 'POST', `/accounts/${to.id}/balances`, { amount: '1' }, uid, {
      'idempotency-key': crypto.randomUUID(),
    });

    const kept = (await keysOf(uid)).map((r) => r.key);
    expect(kept).toHaveLength(2);
    expect(kept).toContain(recent);
    expect(await keysOf(other)).toHaveLength(1);
  });
});

describe('a refusal inside the transaction a key opens', () => {
  it('answers a second valuation for the same day with 409, not a broken transaction', async () => {
    const uid = await newUser('task035');
    const asset = (await (
      await authed(
        app,
        'POST',
        '/assets',
        { name: 'Car', currency: 'EUR', countsInTotal: true },
        uid,
      )
    ).json()) as { id: string };
    const value = (key: string) =>
      authed(
        app,
        'POST',
        `/assets/${asset.id}/valuations`,
        { value: '100', valuedOn: '2026-01-01' },
        uid,
        {
          'idempotency-key': key,
        },
      );

    expect((await value(crypto.randomUUID())).status).toBe(201);
    const same = await value(crypto.randomUUID());

    expect(same.status).toBe(409);
    expect(await same.json()).toMatchObject({ code: 'valuation_exists' });
    expect(await keysOf(uid)).toHaveLength(1);
  });
});
