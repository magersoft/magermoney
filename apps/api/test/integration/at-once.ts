import { afterAll } from 'vitest';
import { createApp } from '../../src/app.js';
import { createDb, type Sql } from '../../src/shared/db/client.js';
import { pgRepos, pgUnitOfWork } from '../../src/shared/db/pg-unit-of-work.js';
import { testDeps } from '../helpers/deps.js';
import { authed, SECRET } from '../helpers/http.js';
import { newDbUser, sql } from './helpers.js';

/** The API over several connections of its own, as its instances have them, and many requests to it at once. */
const dbs = Array.from({ length: 4 }, () => createDb(process.env.DATABASE_URL!));
const apps = dbs.map((db) => {
  const repos = pgRepos(db);
  return createApp(
    testDeps({
      jwtSecret: SECRET,
      repos,
      uow: pgUnitOfWork(db),
      profiles: repos.profiles,
    } as never),
  );
});
export const people: string[] = [];
afterAll(async () => {
  await sql`delete from auth.users where id in ${sql(people)}`;
  await Promise.all([sql, ...dbs].map((db) => db.end()));
});

export type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';
export interface Call {
  what: string;
  method: Method;
  path: string;
  body?: object;
  /** The version the person saw. */
  version?: string | undefined;
}
export interface Answer extends Omit<Call, 'version'> {
  status: number;
  json: never;
}
let turn = 0;
export async function send(uid: string, call: Call): Promise<Answer> {
  const res = await authed(apps[turn++ % apps.length]!, call.method, call.path, call.body, uid, {
    ...(call.version === undefined ? {} : { 'record-version': call.version }),
  });
  return { ...call, status: res.status, json: (await res.json().catch(() => null)) as never };
}
/** All of them at once, in an order nobody has chosen. */
export const atOnce = (uid: string, calls: Call[]) =>
  Promise.all(shuffled(calls).map((call) => send(uid, call)));

export function shuffled<T>(list: readonly T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}
export const times = <T>(n: number, make: (i: number) => T): T[] =>
  Array.from({ length: n }, (_, i) => make(i));

/** What it answers with, once it is sure to have worked. */
export async function made<T = { id: string; version: string; versionWithAmount?: string }>(
  uid: string,
  method: Method,
  path: string,
  body?: object,
): Promise<T> {
  const answer = await send(uid, { what: path, method, path, ...(body ? { body } : {}) });
  if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.status}`);
  return answer.json as T;
}
export const newAccount = (uid: string, name: string, amount = '1000') =>
  made(uid, 'POST', '/accounts', {
    name,
    bank: 'B',
    country: 'US',
    currency: 'USD',
    kind: 'bank_account',
    openingBalance: { amount, recordedAt: '2026-01-01T00:00:00.000Z' },
  });

export const failures = (answers: Answer[]) =>
  answers.filter((a) => a.status >= 500).map((a) => `${a.what} ${a.status}`);

export async function newPerson(prefix: string): Promise<string> {
  const uid = await newDbUser(prefix);
  people.push(uid);
  await pgRepos(sql).userCurrencies.connect(uid, 'USD');
  return uid;
}

/**
 * One transaction of another device, stopped where the test wants it: `run` works in it,
 * and `meet` sends what comes meanwhile and goes on once that waits for this transaction,
 * or has been answered without waiting.
 */
export const whileOpen = <T>(
  run: (tx: Sql, meet: (sent: Promise<unknown>) => Promise<void>) => Promise<T>,
): Promise<T> =>
  sql.begin(async (tx) => {
    const [{ pid }] = (await tx`select pg_backend_pid() as pid`) as unknown as [{ pid: number }];
    return run(tx as unknown as Sql, async (sent) => {
      let answered = false;
      void sent.finally(() => (answered = true));
      for (const end = Date.now() + 10_000; Date.now() < end && !answered;) {
        const [row] = await sql<{ n: number }[]>`
          select count(*)::int as n from pg_stat_activity where ${pid} = any(pg_blocking_pids(pid))`;
        if (row!.n > 0) return;
        await new Promise((r) => setTimeout(r, 10));
      }
    });
  }) as Promise<T>;
