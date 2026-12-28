import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { pgRepos, pgUnitOfWork } from '../../src/shared/db/pg-unit-of-work.js';
import { testDeps } from '../helpers/deps.js';
import {
  DELETIONS,
  EDITS,
  make,
  seenAs,
  type Deletion,
  type Edit,
  type World,
} from '../helpers/edits.js';
import { authed, SECRET } from '../helpers/http.js';
import { asUser, newDbUser, sql } from './helpers.js';

const people: string[] = [];
const person = async () => {
  const id = await newDbUser('t172');
  people.push(id);
  for (const code of ['USD', 'EUR']) await pgRepos(sql).userCurrencies.connect(id, code);
  return id;
};
let other: string;
beforeAll(async () => {
  other = await person();
});
afterAll(async () => {
  await sql`delete from auth.users where id in ${sql(people)}`;
  await sql.end();
});

const repos = pgRepos(sql);
const app = createApp(
  testDeps({ jwtSecret: SECRET, repos, uow: pgUnitOfWork(sql), profiles: repos.profiles } as never),
);
async function world(): Promise<World> {
  const me = await person();
  return {
    call: async (method, path, body, { version, uid = me } = {}) => {
      const res = await authed(
        app,
        method,
        path,
        body,
        uid,
        version === undefined ? {} : { 'record-version': version },
      );
      return { status: res.status, body: (await res.json().catch(() => null)) as never };
    },
  };
}
type Versioned = { version: string };

describe.each(EDITS)('Postgres: $name', (edit: Edit) => {
  const setup = async () => {
    const w = await world();
    const target = await edit.setup(w);
    const version = await target.version();
    const send = (body: object | undefined, over: { version?: string; uid?: string } = {}) =>
      w.call(edit.method, target.path(body), body, over);
    return { target, version, send };
  };

  it('keeps the newer change when the older one arrives after it', async () => {
    const { target, version, send } = await setup();
    const newer = await send(edit.newer, { version });
    expect(newer.status).toBe(200);
    expect((newer.body as Versioned).version).toBe(await target.version());
    const after = await target.reads();

    const late = await send(edit.older, { version });

    expect(late.status).toBe(409);
    expect(late.body).toMatchObject({ code: 'record_changed', current: edit.shows });
    expect(await target.reads()).toEqual(after);
  });

  it('counts a change back to what is there already, and keeps it when the older one arrives', async (test) => {
    const { target, version, send } = await setup();
    const before = await target.reads();
    /* There is nothing to go back to where there was no rate, and a retake always says why. */
    if (!before || edit.writesAgain) return test.skip();
    const same = Object.fromEntries(
      Object.keys(edit.older ?? {}).map((field) => [field, before[field]]),
    );
    /* A switch says it by its address, and `older` is where it stands. */
    const back = await send('archived' in same ? edit.older : same, { version });
    expect(back.status).toBe(200);
    expect(await target.version()).not.toBe(version);

    const late = await send(edit.newer, { version });

    expect(late.status).toBe(409);
    expect(await target.reads()).toMatchObject(
      Object.fromEntries(
        Object.keys(edit.older ?? {})
          .filter((f) => f in before)
          .map((f) => [f, before[f]]),
      ),
    );
  });

  it('writes one of two changes that arrive together over the same version', async () => {
    const { target, version, send } = await setup();
    const both = await Promise.all([send(edit.older, { version }), send(edit.newer, { version })]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const written = both.find((r) => r.status === 200)!.body as Versioned;
    expect(await target.version()).toBe(written.version);
  });

  it('takes the same change again, and the next one over what it left', async () => {
    const { target, version, send } = await setup();
    const first = await send(edit.older, { version });
    const again = await send(edit.older, { version });
    expect([first.status, again.status]).toEqual([200, 200]);
    const next = await send(edit.newer, { version: (again.body as Versioned).version });
    expect(next.status).toBe(200);
    expect(await target.reads()).toMatchObject(edit.shows);
  });

  it.skipIf(edit.own)('has nothing for somebody else, with or without a version', async () => {
    const { target, version, send } = await setup();
    const before = await target.reads();
    for (const over of [{ version }, { version: '1' }, {}]) {
      const res = await send(edit.newer, { ...over, uid: other });
      expect(res.status).toBe(404);
      if ('version' in over) expect(res.body).toMatchObject({ code: 'record_gone' });
      expect(res.body).not.toHaveProperty('current');
    }
    expect(await target.reads()).toEqual(before);
  });
});

describe.each(DELETIONS)('Postgres: $name', (deletion: Deletion) => {
  const setup = async () => {
    const w = await world();
    const target = await deletion.setup(w);
    const version = seenAs(await target.reads());
    const send = (over: { version?: string; uid?: string } = {}) =>
      w.call(target.method, target.path, target.body, over);
    return { ...target, version, send };
  };
  const DONE = [200, 204];

  it('leaves one that was changed since, and deletes it as it was shown', async () => {
    const { reads, change, version, send } = await setup();
    await change();
    const after = await reads();
    const late = await send({ version });
    expect(late.status).toBe(409);
    expect(late.body).toMatchObject({ code: 'record_changed', current: deletion.shows });
    expect(await reads()).toEqual(after);
    const { current } = late.body as { current: Record<string, unknown> };
    expect(DONE).toContain((await send({ version: seenAs(current) })).status);
    expect(await reads()).toBeUndefined();
    expect([200, 404]).toContain((await send({ version })).status);
  });

  it('never deletes what a change at the same moment has made of it', async () => {
    for (let i = 0; i < 5; i += 1) {
      const { reads, change, version, send } = await setup();
      const [changed, deleted] = await Promise.all([change(), send({ version })]);
      expect(changed.status).toBeLessThan(500);
      /* Either the change was first and the record stays, or there was nothing left to change. */
      if (deleted.status === 409) {
        expect(deleted.body).toMatchObject({ current: deletion.shows });
        expect(await reads()).toMatchObject(deletion.shows);
      } else expect(DONE).toContain(deleted.status);
      if (DONE.includes(deleted.status) && deletion.name.startsWith('DELETE /accounts'))
        expect(changed.status).toBe(404);
    }
  });

  it('deletes whatever is there for an app that says no version', async () => {
    const { reads, change, send } = await setup();
    await change();
    expect(DONE).toContain((await send()).status);
    expect(await reads()).toBeUndefined();
  });

  it.skipIf(deletion.own)('has nothing for somebody else', async () => {
    const { reads, version, send } = await setup();
    const before = await reads();
    for (const over of [{ version }, { version: '1' }, {}]) {
      const res = await send({ ...over, uid: other });
      expect(res.status).toBe(404);
      expect(res.body).not.toHaveProperty('current');
    }
    expect(await reads()).toEqual(before);
  });
});

describe('Postgres: a version', () => {
  it('with the amount is another one after every balance, and the version of the row is not', async () => {
    const w = await world();
    const { id } = await make(w, '/accounts', {
      name: 'Main',
      bank: 'Demo',
      country: 'UZ',
      kind: 'bank_account',
      isSpending: true,
      currency: 'USD',
    });
    const read = async () =>
      ((await w.call('GET', '/accounts')).body as Record<string, unknown>[]).find(
        (a) => a.id === id,
      )!;
    const seen = [await read()];
    for (const amount of ['1', '1']) {
      await w.call('POST', `/accounts/${id}/balances`, { amount });
      seen.push(await read());
    }
    expect(new Set(seen.map((a) => a.versionWithAmount)).size).toBe(3);
    expect(new Set(seen.map((a) => a.version)).size).toBe(1);
  });

  const goal = async (w: World) =>
    (await w.call('POST', '/goals', { name: 'Car', targetAmount: '1', currency: 'USD' }))
      .body as Versioned & { id: string };

  it('is another one after each of many changes sent at once, all within a few milliseconds', async () => {
    const w = await world();
    const { id } = await goal(w);
    const answers = await Promise.all(
      Array.from({ length: 60 }, (_, i) =>
        w.call('PATCH', `/goals/${id}`, { targetAmount: String(i + 2) }),
      ),
    );
    expect(new Set(answers.map((a) => (a.body as Versioned).version)).size).toBe(60);
  });

  it('tells apart two changes with one and the same updated_at', async () => {
    const w = await world();
    const { id, version } = await goal(w);
    const at = '2026-09-01T00:00:00.000Z';
    const [row] = await sql<{ on: boolean }[]>`
      select exists (select 1 from information_schema.columns
        where table_name = 'goals' and column_name = 'updated_at') as on`;
    expect(row!.on).toBe(true);
    await sql`alter table goals disable trigger user`;
    try {
      const versions = [version];
      for (const amount of ['2', '3']) {
        await sql`update goals set target_amount = ${amount}, updated_at = ${at} where id = ${id}`;
        const [goals] = (await w.call('GET', '/goals')).body as Versioned[];
        versions.push(goals!.version);
      }
      expect(new Set(versions).size).toBe(3);
    } finally {
      await sql`alter table goals enable trigger user`;
    }
  });

  it('a taken day of a valuation is refused as before, with a version too', async () => {
    const w = await world();
    const asset = (await w.call('POST', '/assets', { name: 'Flat', currency: 'USD' })).body as {
      id: string;
    };
    const list = `/assets/${asset.id}/valuations`;
    await w.call('POST', list, { value: '1', valuedOn: '2026-09-01' });
    const second = (await w.call('POST', list, { value: '2', valuedOn: '2026-09-02' }))
      .body as Versioned & { id: string };
    const res = await w.call(
      'PATCH',
      `/valuations/${second.id}`,
      { valuedOn: '2026-09-01' },
      { version: second.version },
    );
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'valuation_exists' });
  });

  it('gives nobody a right they had not: RLS hides and keeps the row of another person', async () => {
    const w = await world();
    const { id, version } = await goal(w);
    const seen = await asUser(other, (tx) => tx`select xmin::text from goals where id = ${id}`);
    expect(seen).toHaveLength(0);
    const changed = await asUser(
      other,
      (tx) => tx`update goals set name = 'Theirs' where id = ${id}`,
    );
    expect(changed.count).toBe(0);
    const [mine] = (await w.call('GET', '/goals')).body as Versioned[];
    expect(mine!.version).toBe(version);
  });
});
