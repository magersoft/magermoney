import { afterAll, describe, expect, it } from 'vitest';
import { Decimal } from '@magermoney/domain';
import { createApp } from '../../src/app.js';
import { createDb } from '../../src/shared/db/client.js';
import { pgRepos, pgUnitOfWork } from '../../src/shared/db/pg-unit-of-work.js';
import { testDeps } from '../helpers/deps.js';
import { authed, SECRET } from '../helpers/http.js';
import { newDbUser, sql } from './helpers.js';

/**
 * Whatever changes more than one account holds them in one order, by id, and before
 * anything else (TASK-176). Two that hold them in different orders wait for each other,
 * and Postgres ends one of them: a 500 for a write there was no reason to refuse.
 *
 * Real transactions over several connections, as the instances of the API have them.
 */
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
const people: string[] = [];
afterAll(async () => {
  await sql`delete from auth.users where id in ${sql(people)}`;
  await Promise.all([sql, ...dbs].map((db) => db.end()));
});

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';
interface Call {
  what: string;
  method: Method;
  path: string;
  body?: object;
}
interface Answer extends Call {
  status: number;
  json: never;
}
let turn = 0;
async function send(uid: string, call: Call): Promise<Answer> {
  const res = await authed(apps[turn++ % apps.length]!, call.method, call.path, call.body, uid);
  return { ...call, status: res.status, json: (await res.json().catch(() => null)) as never };
}
/** All of them at once, in an order nobody has chosen. */
const atOnce = (uid: string, calls: Call[]) =>
  Promise.all(shuffled(calls).map((call) => send(uid, call)));

function shuffled<T>(list: readonly T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}
const times = <T>(n: number, make: (i: number) => T): T[] =>
  Array.from({ length: n }, (_, i) => make(i));

const ACCOUNTS = 8;
const OPENING = '10000';
interface Account {
  id: string;
  balance: string;
  goalId: string | null;
  archivedAt: string | null;
}
async function person() {
  const uid = await newDbUser('t176');
  people.push(uid);
  await pgRepos(sql).userCurrencies.connect(uid, 'USD');
  const ids: string[] = [];
  for (let i = 0; i < ACCOUNTS; i++) {
    const made = await send(uid, {
      what: 'account',
      method: 'POST',
      path: '/accounts',
      body: {
        name: `Account ${i}`,
        bank: 'B',
        country: 'US',
        currency: 'USD',
        kind: 'bank_account',
        openingBalance: { amount: OPENING, recordedAt: '2026-01-01T00:00:00.000Z' },
      },
    });
    expect(made.status).toBe(201);
    ids.push((made.json as { id: string }).id);
  }
  return { uid, ids };
}
const accountsOf = async (uid: string) =>
  (await send(uid, { what: 'read', method: 'GET', path: '/accounts' })).json as Account[];
const failures = (answers: Answer[]) =>
  answers.filter((a) => a.status >= 500).map((a) => `${a.what} ${a.status}`);

const order = (ids: string[]): Call => ({
  what: 'order',
  method: 'PATCH',
  path: '/accounts/order',
  body: { ids: shuffled(ids) },
});
const transfer = (ids: string[]): Call => {
  const [from, to] = shuffled(ids);
  return {
    what: 'transfer',
    method: 'POST',
    path: '/transfers',
    body: { fromAccountId: from, toAccountId: to, amountSent: '10', amountReceived: '9.5' },
  };
};
const archive = (ids: string[], i: number): Call => ({
  what: 'archive',
  method: 'POST',
  path: `/accounts/${ids[i % ids.length]}/${i % 2 ? 'archive' : 'unarchive'}`,
});

/** What the transfers on record say each account must hold. */
async function agreesWithTransfers(uid: string, ids: string[]) {
  const rows = await sql<
    { fromAccountId: string; toAccountId: string; amountSent: string; amountReceived: string }[]
  >`
    select from_account_id, to_account_id, amount_sent, amount_received from transfers where user_id = ${uid}`;
  const held = new Map(ids.map((id) => [id, new Decimal(OPENING)]));
  for (const t of rows) {
    held.set(t.fromAccountId, held.get(t.fromAccountId)!.minus(t.amountSent));
    held.set(t.toAccountId, held.get(t.toAccountId)!.plus(t.amountReceived));
  }
  const accounts = await accountsOf(uid);
  expect(Object.fromEntries(accounts.map((a) => [a.id, new Decimal(a.balance).toFixed()]))).toEqual(
    Object.fromEntries([...held].map(([id, amount]) => [id, amount.toFixed()])),
  );
  return rows.length;
}

describe('accounts changed together', () => {
  it.each([1, 2, 3])(
    'are put in order while transfers and the archive change them, series %i',
    async () => {
      const { uid, ids } = await person();
      const orders = times(40, () => order(ids));
      const answers = await atOnce(uid, [
        ...orders,
        ...times(60, () => transfer(ids)),
        ...times(40, (i) => archive(ids, i)),
      ]);

      expect(failures(answers)).toEqual([]);
      expect(answers.filter((a) => a.what === 'order').map((a) => a.status)).toEqual(
        times(40, () => 204),
      );
      expect(answers.filter((a) => a.what === 'archive').map((a) => a.status)).toEqual(
        times(40, () => 200),
      );
      const written = answers.filter((a) => a.what === 'transfer' && a.status === 201).length;
      expect(written).toBeGreaterThan(0);
      expect(await agreesWithTransfers(uid, ids)).toBe(written);
      /* The order is one of those that were asked for, whole, and not a mix of two. */
      const now = (await accountsOf(uid)).map((a) => a.id).join();
      expect(orders.map((o) => (o.body as { ids: string[] }).ids.join())).toContain(now);
    },
    60_000,
  );

  it.each([1, 2, 3])(
    'are taken by goals and let go of while transfers and the order change them, series %i',
    async () => {
      const { uid, ids } = await person();
      const goals: string[] = [];
      for (let i = 0; i < 24; i++) {
        const made = await send(uid, {
          what: 'goal',
          method: 'POST',
          path: '/goals',
          body: { name: `Goal ${i}`, targetAmount: '1', currency: 'USD' },
        });
        goals.push((made.json as { id: string }).id);
      }
      const [first, second] = goals as [string, string];
      for (const [i, id] of shuffled(ids).entries())
        await send(uid, {
          what: 'link',
          method: 'PATCH',
          path: `/accounts/${id}`,
          body: { goalId: i % 2 ? first : second },
        });

      const answers = await atOnce(uid, [
        ...times(24, () => order(ids)),
        ...times(40, () => transfer(ids)),
        ...goals.map((id, i): Call => ({
          what: i % 2 ? 'goal deleted' : 'goal archived',
          method: i % 2 ? 'DELETE' : 'PATCH',
          path: `/goals/${id}`,
          ...(i % 2 ? {} : { body: { archivedAt: '2026-12-01T00:00:00.000Z' } }),
        })),
        ...times(24, (i): Call => ({
          what: 'link',
          method: 'PATCH',
          path: `/accounts/${ids[i % ids.length]}`,
          body: { goalId: i % 3 ? goals[i] : null },
        })),
        ...times(12, (i): Call => ({
          what: 'goal with accounts',
          method: 'POST',
          path: '/goals',
          body: {
            name: `New ${i}`,
            targetAmount: '1',
            currency: 'USD',
            accountIds: shuffled(ids).slice(0, 3),
          },
        })),
      ]);

      expect(failures(answers)).toEqual([]);
      await agreesWithTransfers(uid, ids);
      /* A goal that has gone to the archive, or is no more, holds no account. */
      const left = (await send(uid, { what: 'read', method: 'GET', path: '/goals' })).json as {
        id: string;
        archivedAt: string | null;
      }[];
      const open = new Set(left.filter((g) => g.archivedAt === null).map((g) => g.id));
      expect(
        (await accountsOf(uid)).filter((a) => a.goalId !== null && !open.has(a.goalId)),
      ).toEqual([]);
    },
    60_000,
  );

  it('are not put in order, or held, by somebody else', async () => {
    const mine = await person();
    const theirs = await person();
    const before = (await accountsOf(mine.uid)).map((a) => a.id);
    for (const ids of [mine.ids, [...theirs.ids, mine.ids[0]!]]) {
      const refused = await send(theirs.uid, order(ids));
      expect([refused.status, refused.json]).toMatchObject([400, { code: 'unknown_account' }]);
    }
    expect((await accountsOf(mine.uid)).map((a) => a.id)).toEqual(before);
  });
});
