import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { MemoryProfileRepository } from '../src/modules/profiles/infrastructure/memory-profile-repository.js';
import type { Profile } from '../src/modules/profiles/application/profile-repository.js';
import { memoryRepos, testDeps } from './helpers/deps.js';
import { authed, OTHER, SECRET, UID } from './helpers/http.js';
import { DELETIONS, EDITS, seenAs, type Deletion, type Edit, type World } from './helpers/edits.js';

const profile = (id: string): Profile => ({
  id,
  displayName: 'Demo',
  locale: 'en',
  defaultCurrency: 'USD',
  reportingCurrencies: ['USD'],
  onboardingCompletedAt: null,
  avatarEmoji: null,
  avatarColor: null,
});

async function world(): Promise<World> {
  const profiles = new MemoryProfileRepository([profile(UID), profile(OTHER)]);
  const repos = memoryRepos(profiles);
  for (const id of [UID, OTHER])
    for (const code of ['USD', 'EUR']) await repos.userCurrencies.connect(id, code);
  const app = createApp(testDeps({ jwtSecret: SECRET, profiles, repos }));
  return {
    call: async (method, path, body, { version, uid = UID } = {}) => {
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

/** Every edit the app can send, by its route: the list of TASK-172. */
describe.each(EDITS)('$name', (edit: Edit) => {
  const setup = async () => {
    const w = await world();
    const target = await edit.setup(w);
    const version = await target.version();
    const send = (body: object | undefined, over: { version?: string; uid?: string } = {}) =>
      w.call(edit.method, target.path(body), body, over);
    return { w, target, version, send };
  };

  it('answers with the version the record has now', async () => {
    const { target, version, send } = await setup();
    expect(version).toEqual(expect.any(String));
    const res = await send(edit.newer, { version });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ version: expect.any(String) });
    expect((res.body as { version: string }).version).not.toBe(version);
    expect(await target.version()).toBe((res.body as { version: string }).version);
  });

  it('refuses an older change that arrives after a newer one', async () => {
    const { target, version, send } = await setup();
    await send(edit.newer, { version });
    const after = await target.reads();

    const late = await send(edit.older, { version });

    expect(late.status).toBe(409);
    expect(late.body).toMatchObject({ code: 'record_changed', current: edit.shows });
    expect(await target.reads()).toEqual(after);
    expect(after).toMatchObject(edit.shows);
  });

  it('takes the same change again after its answer was lost', async () => {
    const { target, version, send } = await setup();
    const first = await send(edit.newer, { version });
    const again = await send(edit.newer, { version });
    expect(again.status).toBe(200);
    expect(again.body).toEqual(
      edit.writesAgain
        ? { ...(first.body as object), version: expect.any(String), takenAt: expect.any(String) }
        : first.body,
    );
    expect(await target.reads()).toMatchObject(edit.shows);
  });

  it('takes a change over the version the one before it left', async () => {
    const { version, send } = await setup();
    const first = await send(edit.older, { version });
    const next = await send(edit.newer, {
      version: (first.body as { version: string }).version,
    });
    expect(next.status).toBe(200);
    expect(next.body).toMatchObject(edit.shows);
  });

  it('takes a change that says no version, as the app before this one sends it', async () => {
    const { target, version, send } = await setup();
    await send(edit.older, { version });
    expect((await send(edit.newer)).status).toBe(200);
    expect(await target.reads()).toMatchObject(edit.shows);
  });

  it.skipIf(edit.own)('does not show or change the record of somebody else', async () => {
    const { target, version, send } = await setup();
    const before = await target.reads();
    for (const over of [{ version }, { version: 'another' }, {}]) {
      const res = await send(edit.newer, { ...over, uid: OTHER });
      expect(res.status).toBe(404);
      if ('version' in over) expect(res.body).toMatchObject({ code: 'record_gone' });
      expect(JSON.stringify(res.body)).not.toContain('current');
    }
    expect(await target.reads()).toEqual(before);
  });
});

/** Every deletion the app can ask for (TASK-175). */
describe.each(DELETIONS)('$name', (deletion: Deletion) => {
  const setup = async () => {
    const w = await world();
    const target = await deletion.setup(w);
    const version = seenAs(await target.reads());
    const send = (over: { version?: string; uid?: string } = {}) =>
      w.call(target.method, target.path, target.body, over);
    return { ...target, version, send };
  };
  const done = (status: number) => expect([200, 204]).toContain(status);

  it('deletes the record the person saw', async () => {
    const { reads, version, send } = await setup();
    done((await send({ version })).status);
    expect(await reads()).toBeUndefined();
  });

  it('leaves one that was changed since, and shows it as it is', async () => {
    const { reads, change, version, send } = await setup();
    await change();
    const after = await reads();
    const late = await send({ version });
    expect(late.status).toBe(409);
    expect(late.body).toMatchObject({ code: 'record_changed', current: deletion.shows });
    expect(await reads()).toEqual(after);
    /* The person decides anew over what they were shown. */
    const { current } = late.body as { current: Record<string, unknown> };
    done((await send({ version: seenAs(current) })).status);
    expect(await reads()).toBeUndefined();
  });

  it('is a success, or a 404, when it is asked for again', async () => {
    const { version, send } = await setup();
    await send({ version });
    const again = await send({ version });
    expect([200, 404]).toContain(again.status);
    expect(again.body ?? {}).not.toHaveProperty('current');
  });

  it('deletes whatever is there for an app that says no version', async () => {
    const { reads, change, send } = await setup();
    await change();
    done((await send()).status);
    expect(await reads()).toBeUndefined();
  });

  it.skipIf(deletion.own)('has nothing for somebody else', async () => {
    const { reads, version, send } = await setup();
    const before = await reads();
    for (const over of [{ version }, { version: 'another' }, {}]) {
      const res = await send({ ...over, uid: OTHER });
      expect(res.status).toBe(404);
      expect(res.body).not.toHaveProperty('current');
    }
    expect(await reads()).toEqual(before);
  });
});

describe('the version a change says', () => {
  it('is refused when it cannot be one', async () => {
    const w = await world();
    const goal = await w.call('POST', '/goals', {
      name: 'Car',
      targetAmount: '500',
      currency: 'USD',
    });
    const { id } = goal.body as { id: string };
    const res = await w.call(
      'PATCH',
      `/goals/${id}`,
      { name: 'Bike' },
      { version: 'x'.repeat(65) },
    );
    expect(res.status).toBe(400);
  });

  it('of a manual rate that was removed since is told by an empty record', async () => {
    const w = await world();
    const rate = { base: 'EUR', date: '2026-09-01', value: '1.1' };
    const { version } = (await w.call('PUT', '/rates/manual', rate, { version: 'none' })).body as {
      version: string;
    };
    await w.call('DELETE', '/rates/manual?base=EUR&date=2026-09-01');
    const late = await w.call('PUT', '/rates/manual', { ...rate, value: '1.2' }, { version });
    expect(late.status).toBe(409);
    expect(late.body).toMatchObject({ code: 'record_changed', current: null });
  });

  it('of a retake sent again freezes the balances of now', async () => {
    const w = await world();
    const retake = EDITS.find((e) => e.name.includes('retake'))!;
    const target = await retake.setup(w);
    const version = await target.version();
    await w.call('POST', target.path(undefined), { comment: 'x' }, { version });
    const [account] = (await w.call('GET', '/accounts')).body as { id: string }[];
    await w.call('POST', `/accounts/${account!.id}/balances`, { amount: '250' });
    const again = await w.call('POST', target.path(undefined), { comment: 'x' }, { version });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ balances: [{ amount: '250' }] });
  });

  it('passes the preflight of the browser', async () => {
    const app = createApp(testDeps({ jwtSecret: SECRET, corsOrigins: ['https://app.example'] }));
    const res = await app.request('/goals/1', {
      method: 'OPTIONS',
      headers: {
        origin: 'https://app.example',
        'access-control-request-method': 'PATCH',
        'access-control-request-headers': 'authorization,content-type,record-version',
      },
    });
    expect(res.headers.get('access-control-allow-headers')).toContain('record-version');
  });

  it('of an expense with a category typed in is the same change when it is sent again', async () => {
    const w = await world();
    const made = await w.call('POST', '/expenses', {
      name: 'Rent',
      categoryName: 'Home',
      amount: '10',
      currency: 'USD',
      period: 'monthly',
    });
    const { id, version } = made.body as { id: string; version: string };
    const change = { categoryName: 'Flat' };
    const first = await w.call('PATCH', `/expenses/${id}`, change, { version });
    const again = await w.call('PATCH', `/expenses/${id}`, change, { version });
    expect(again).toEqual(first);
  });
});
