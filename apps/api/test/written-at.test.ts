import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SystemClock } from '@magermoney/domain';
import { createApp } from '../src/app.js';
import { testDeps } from './helpers/deps.js';
import { authed, SECRET } from './helpers/http.js';

/**
 * A write that waited for a connection reaches the server after others that were made
 * after it (TASK-183). Every test tells the days apart by moving the clock of the server.
 */
const at = (moment: string) => vi.setSystemTime(new Date(moment));
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  at('2026-11-28T10:00:00.000Z');
});
afterEach(() => void vi.useRealTimers());

async function setup() {
  const app = createApp(testDeps({ jwtSecret: SECRET, clock: new SystemClock() }));
  const read = async (path: string) => (await authed(app, 'GET', path)).json();
  const send = async (path: string, body: object, key: string = randomUUID()) => {
    const res = await authed(app, 'POST', path, body, undefined, { 'idempotency-key': key });
    return {
      status: res.status,
      body: await res.json(),
      key,
      replayed: res.headers.get('idempotent-replayed'),
    };
  };
  const account = async (name: string, amount: string) =>
    (
      await send('/accounts', {
        name,
        bank: 'Kapital',
        country: 'UZ',
        kind: 'bank_account',
        isSpending: false,
        currency: 'USD',
        openingBalance: { amount, recordedAt: '2026-11-01T00:00:00.000Z' },
      })
    ).body.id as string;
  const east = await account('East', '900');
  const west = await account('West', '500');
  const source = (
    await send('/income-sources', {
      name: 'Wages',
      grossAmount: '1000',
      currency: 'USD',
      activeFrom: '2026-01-01',
    })
  ).body.id as string;
  const balance = (id: string, amount: string, more: object = {}, key?: string) =>
    send(`/accounts/${id}/balances`, { amount, ...more }, key);
  const transfer = (amountSent: string, more: object = {}, key?: string) =>
    send('/transfers', { fromAccountId: west, toAccountId: east, amountSent, ...more }, key);
  const inflow = (amount: string, more: object = {}, key?: string) =>
    send('/inflows', { incomeSourceId: source, amount, ...more }, key);
  const held = async (id: string) =>
    ((await read('/accounts')) as { id: string; balance: string }[]).find((a) => a.id === id)!
      .balance;
  const newest = async (id: string) => (await read(`/accounts/${id}/balances`))[0];
  const change = async (path: string, body: object) =>
    (await authed(app, 'PATCH', path, body)).status;
  /* Whoever writes next has seen all this: a second has passed. */
  vi.setSystemTime(Date.now() + 1000);
  return { app, read, send, east, west, source, balance, transfer, inflow, held, newest, change };
}
const ago = (ms: number, after?: string[]) => ({ written: { ago: ms, ...(after && { after }) } });

/* First in the file: the memory repositories stamp a row later than any before it, whatever the clock says. */
describe('an Inflow on no Account written before a close', () => {
  async function closed() {
    const all = await setup();
    at('2026-11-30T10:00:00.000Z');
    expect((await all.send('/snapshots', { month: '2026-10' })).status).toBe(201);
    at('2026-12-01T12:00:00.000Z');
    expect((await all.send('/snapshots', { month: '2026-11' })).status).toBe(201);
    const [, november] = await all.read('/snapshots');
    const since = (ms: number) => new Date(Date.parse(november.takenAt) + ms).toISOString();
    at(since(HOUR));
    return { ...all, since };
  }

  it('is of the month it was written in, and the month is named', async () => {
    const { inflow, since } = await closed();
    const late = await inflow('200', { receivedOn: '2026-12-01', ...ago(3 * HOUR) });
    expect(late.body).toMatchObject({ createdAt: since(-2 * HOUR), closedMonth: '2026-11' });
  });

  it('a late separate receipt and its replay never claim that a closed month changed', async () => {
    const { change, source, inflow } = await closed();
    expect(await change('/income-sources/' + source, { separate: true })).toBe(200);
    const input = { receivedOn: '2026-11-30' };
    const first = await inflow('200', input);
    expect(first.status).toBe(201);
    expect(first.body.closedMonth).toBeNull();
    const again = await inflow('200', input, first.key);
    expect(again.body).toMatchObject({ id: first.body.id, closedMonth: null });
  });

  it('is of the running month when it was written after it, and on an Account', async () => {
    const { east, inflow, since } = await closed();
    const receivedOn = '2026-12-01';
    expect((await inflow('200', { receivedOn, ...ago(HOUR / 2) })).body).toMatchObject({
      createdAt: since(HOUR / 2),
      closedMonth: null,
    });
    const credited = await inflow('200', { receivedOn, accountId: east, ...ago(3 * HOUR) });
    expect(credited.body.closedMonth).toBeNull();
    expect(credited.body.createdAt >= since(HOUR)).toBe(true);
  });

  it('names the month for one dated before the close by hand, too', async () => {
    const { inflow } = await closed();
    expect((await inflow('200', { receivedOn: '2026-11-30' })).body.closedMonth).toBe('2026-11');
    /* The first close has no month before it to count from. */
    expect((await inflow('200', { receivedOn: '2026-11-29' })).body.closedMonth).toBeNull();
    expect((await inflow('200', { receivedOn: '2026-12-01' })).body.closedMonth).toBeNull();
  });

  it('does not take the word of a clock that puts it before its own day', async () => {
    const { inflow, since } = await closed();
    const wrong = await inflow('200', { receivedOn: '2026-12-01', ...ago(3 * DAY) });
    expect(wrong.body.closedMonth).toBeNull();
    expect(wrong.body.createdAt >= since(HOUR)).toBe(true);
  });
});

describe('a balance written before money moved on the Account', () => {
  it('is not written, and both numbers are told', async () => {
    const { east, balance, transfer, held, read } = await setup();
    at('2026-11-28T12:00:00.000Z');
    await transfer('50');
    at('2026-11-28T14:00:00.000Z');

    const late = await balance(east, '300', ago(3 * HOUR));

    expect(late.status).toBe(409);
    expect(late.body).toMatchObject({
      code: 'balance_moved',
      moved: [{ accountId: east, balance: '950', together: '350' }],
    });
    expect(await held(east)).toBe('950');
    expect(await read(`/accounts/${east}/balances`)).toHaveLength(2);
  });

  it('counts the Transfers out, the fee of one and the Inflows too', async () => {
    const { east, west, balance, transfer, inflow } = await setup();
    at('2026-11-28T12:00:00.000Z');
    await transfer('50', { amountReceived: '49.5' });
    await inflow('20.25', { accountId: west });
    at('2026-11-28T14:00:00.000Z');

    expect((await balance(west, '480', ago(3 * HOUR))).body.moved).toMatchObject([
      { accountId: west, balance: '470.25', together: '450.25' },
    ]);
    expect((await balance(east, '300', ago(3 * HOUR))).body.moved[0].together).toBe('349.5');
  });

  it('is written as the person has chosen, and asks again only about what has come since', async () => {
    const { east, balance, transfer, held, newest } = await setup();
    at('2026-11-28T12:00:00.000Z');
    await transfer('50');
    at('2026-11-28T14:00:00.000Z');
    const { key, body } = await balance(east, '300', ago(3 * HOUR));
    const over = (moved: { accountId: string; entryId: string }[], ms: number) => ({
      written: { ago: ms, over: moved.map(({ accountId, entryId }) => ({ accountId, entryId })) },
    });
    at('2026-11-28T15:00:00.000Z');
    /* It was written before the question was asked, and has arrived after it. */
    await transfer('10', ago(2 * HOUR));
    at('2026-11-28T16:00:00.000Z');

    const answered = await balance(east, '350', over(body.moved, 2 * HOUR), key);
    expect(answered.body.moved).toMatchObject([{ balance: '960', together: '360' }]);

    const done = await balance(east, '360', over(answered.body.moved, 1000), key);
    expect(done.status).toBe(201);
    expect(await held(east)).toBe('360');
    expect((await newest(east)).recordedAt).toBe('2026-11-28T15:59:59.000Z');
  });

  it('is asked about anew when what was shown is there no more', async () => {
    const { app, east, balance, transfer, held } = await setup();
    at('2026-11-28T12:00:00.000Z');
    const { body: gone } = await transfer('50');
    at('2026-11-28T14:00:00.000Z');
    const [asked] = (await balance(east, '300', ago(3 * HOUR))).body.moved;
    await authed(app, 'DELETE', `/transfers/${gone.id}`);
    const over = [{ accountId: east, entryId: asked.entryId }];
    const answered = await balance(east, '350', { written: { ago: 0, over } });
    expect(answered.body.moved).toMatchObject([{ balance: '900', together: null }]);
    expect(await held(east)).toBe('900');
  });

  it('is not asked about when what came has come to nothing', async () => {
    const { send, east, west, balance, transfer, held } = await setup();
    at('2026-11-28T12:00:00.000Z');
    await transfer('50');
    await send('/transfers', { fromAccountId: east, toAccountId: west, amountSent: '50.00' });
    at('2026-11-28T14:00:00.000Z');
    expect((await balance(east, '300', ago(3 * HOUR))).status).toBe(201);
    expect(await held(east)).toBe('300');
  });

  it('has nothing worked out for it where the balance itself was written anew', async () => {
    const { east, balance, transfer } = await setup();
    at('2026-11-28T12:00:00.000Z');
    await transfer('50');
    at('2026-11-28T13:00:00.000Z');
    await balance(east, '700', ago(0));
    at('2026-11-28T14:00:00.000Z');
    expect((await balance(east, '300', ago(3 * HOUR))).body.moved).toMatchObject([
      { accountId: east, balance: '700', together: null },
    ]);
  });

  it('is asked about past a page of entries', async () => {
    const { east, balance, transfer } = await setup();
    for (let i = 0; i < 60; i += 1) {
      at(`2026-11-28T12:${String(i).padStart(2, '0')}:00.000Z`);
      await transfer('1');
    }
    at('2026-11-28T14:00:00.000Z');
    expect((await balance(east, '300', ago(3 * HOUR))).body.moved[0].together).toBe('360');
  });
});

describe('a balance nobody else has touched', () => {
  it('is dated by when it was written, not by when it has arrived', async () => {
    const { east, balance, newest } = await setup();
    at('2026-11-30T09:00:00.000Z');
    expect((await balance(east, '300', ago(2 * DAY - HOUR))).status).toBe(201);
    expect((await newest(east)).recordedAt).toBe('2026-11-28T10:00:00.000Z');
  });

  it('goes over the Transfer the same device made before it', async () => {
    const { east, balance, transfer, held, newest } = await setup();
    at('2026-11-30T09:00:00.000Z');
    const first = await transfer('50', ago(2 * DAY - 2 * HOUR));
    const second = await balance(east, '930', ago(2 * DAY - 3 * HOUR, [first.key]));
    expect([first.status, second.status]).toEqual([201, 201]);
    expect(await held(east)).toBe('930');
    expect((await newest(east)).recordedAt).toBe('2026-11-28T12:00:00.000Z');
  });

  it('is not asked about a write of its own that was slower on the way', async () => {
    const { east, balance, transfer, inflow, held, newest } = await setup();
    at('2026-11-28T12:00:00.000Z');
    const slow = await transfer('50', ago(0));
    const paid = await inflow('5', { accountId: east, ...ago(0) });
    const own = await balance(east, '955', ago(0));
    /* All three arrived later than the press, by the count of the server. */
    const after = [slow.key, paid.key, own.key];
    expect((await balance(east, '930', ago(2000, after))).status).toBe(201);
    expect(await held(east)).toBe('930');
    /* Over the last of them, not under it. */
    expect((await newest(east)).recordedAt).toBe('2026-11-28T12:00:00.000Z');
  });

  it('is asked about when only some of what came was its own', async () => {
    const { east, balance, transfer } = await setup();
    at('2026-11-28T12:00:00.000Z');
    const own = await transfer('50', ago(0));
    await transfer('7', ago(0));
    const late = await balance(east, '930', ago(2000, [own.key, randomUUID()]));
    expect(late.body.moved[0].together).toBe('937');
  });

  it('is asked nothing when it is dated by hand before what the person saw', async () => {
    const { east, balance, transfer, held } = await setup();
    at('2026-11-28T11:00:00.000Z');
    await transfer('50');
    at('2026-11-28T13:00:00.000Z');
    await transfer('10');
    at('2026-11-28T14:00:00.000Z');
    const past = await balance(east, '880', {
      recordedAt: '2026-11-20T00:00:00.000Z',
      ...ago(2 * HOUR),
    });
    expect(past.status).toBe(201);
    expect(await held(east)).toBe('960');
    /* Dated after it, it was to be the balance of now. */
    const now = await balance(east, '880', {
      recordedAt: '2026-11-28T11:30:00.000Z',
      ...ago(2 * HOUR),
    });
    expect(now.body.moved).toMatchObject([{ accountId: east, balance: '960', together: '890' }]);
  });
});

describe('a Transfer or an Inflow written before a balance that may count it', () => {
  it('is not put on that balance in silence', async () => {
    const { east, west, balance, transfer, inflow, held, read, newest } = await setup();
    at('2026-11-28T12:00:00.000Z');
    await balance(east, '950');
    at('2026-11-28T14:00:00.000Z');

    const late = await transfer('50', ago(3 * HOUR));
    expect(late.status).toBe(409);
    expect(late.body).toMatchObject({
      code: 'balance_written_since',
      moved: [{ accountId: east, balance: '950', together: '1000' }],
    });
    expect((await inflow('20', { accountId: east, ...ago(3 * HOUR) })).body).toMatchObject({
      code: 'balance_written_since',
      moved: [{ accountId: east, balance: '950', together: '970' }],
    });
    expect(await read('/transfers')).toEqual([]);
    expect(await read('/inflows')).toEqual([]);

    await balance(west, '450');
    expect((await transfer('50', ago(3 * HOUR))).body.moved).toMatchObject([
      { accountId: west, balance: '450', together: '400' },
      { accountId: east, balance: '950', together: '1000' },
    ]);
    /* Said to be on top of what was shown, it is; not on top of a newer one. */
    const { moved } = (await transfer('50', ago(3 * HOUR))).body;
    const over = moved.map((m: { accountId: string; entryId: string }) => ({
      accountId: m.accountId,
      entryId: m.entryId,
    }));
    await balance(west, '450');
    const answer = { written: { ago: 0, over } };
    expect((await transfer('50', answer)).body.moved).toMatchObject([{ accountId: west }]);
    over[0].entryId = (await newest(west)).id;
    expect((await transfer('50', answer)).status).toBe(201);
    expect([await held(west), await held(east)]).toEqual(['400', '1000']);
  });

  it('goes over another movement, for both are sums', async () => {
    const { east, transfer, inflow, held, newest } = await setup();
    at('2026-11-28T12:00:00.000Z');
    await transfer('50');
    at('2026-11-30T14:00:00.000Z');
    const written = ago(2 * DAY + 3 * HOUR);
    expect((await transfer('10', written)).status).toBe(201);
    expect(
      (await inflow('5', { accountId: east, receivedOn: '2026-11-28', ...written })).status,
    ).toBe(201);
    expect(await held(east)).toBe('965');
    expect((await newest(east)).recordedAt).toBe('2026-11-28T12:00:00.000Z');
  });

  it('is asked nothing when the balance is of the same device', async () => {
    const { east, balance, transfer, held } = await setup();
    at('2026-11-28T12:00:00.000Z');
    const own = await balance(east, '950', ago(0));
    expect((await transfer('50', ago(1000, [own.key]))).status).toBe(201);
    expect(await held(east)).toBe('1000');
  });
});

describe('what came to the Account since', () => {
  const at12 = '2026-11-28T12:00:00.000Z';
  const at14 = () => at('2026-11-28T14:00:00.000Z');

  it('is asked about whatever day it is dated by', async () => {
    const { east, balance, transfer, inflow, held } = await setup();
    at(at12);
    expect((await inflow('50', { accountId: east, receivedOn: '2026-11-27' })).status).toBe(201);
    expect((await transfer('7', { occurredAt: '2026-11-28T08:00:00.000Z' })).status).toBe(201);
    at14();
    const late = await balance(east, '300', ago(3 * HOUR));
    expect(late.body.moved).toMatchObject([
      {
        balance: '957',
        together: '357',
        since: [
          { kind: 'transfer', recordedAt: '2026-11-28T08:00:00.000Z', receivedOn: null },
          { kind: 'inflow', receivedOn: '2026-11-27' },
        ],
      },
    ]);
    expect(await held(east)).toBe('957');
  });

  it('is told by what it was, when it came and how much, the newest first', async () => {
    const { east, west, balance, transfer, inflow, send } = await setup();
    at(at12);
    await transfer('50', { amountReceived: '49.5' });
    at('2026-11-28T12:10:00.000Z');
    await inflow('20', { accountId: east });
    at('2026-11-28T12:20:00.000Z');
    await send('/transfers', { fromAccountId: east, toAccountId: west, amountSent: '5' });
    at14();
    const [asked] = (await balance(east, '300', ago(3 * HOUR))).body.moved;
    const told = { edited: false, receivedOn: null };
    expect(asked).toMatchObject({ together: '364.5', more: 0 });
    expect(asked.since).toEqual([
      {
        ...told,
        kind: 'transfer',
        name: 'West',
        amount: '-5',
        cameAt: expect.stringMatching(/^2026-11-28T12:20:00/),
        recordedAt: '2026-11-28T12:20:00.000Z',
      },
      {
        ...told,
        kind: 'inflow',
        name: 'Wages',
        amount: '20',
        cameAt: expect.stringMatching(/^2026-11-28T12:10:00/),
        recordedAt: '2026-11-28T12:10:00.000Z',
        receivedOn: '2026-11-28',
      },
      {
        ...told,
        kind: 'transfer',
        name: 'West',
        amount: '49.5',
        cameAt: expect.stringMatching(/^2026-11-28T12:00:00/),
        recordedAt: at12,
      },
    ]);
  });

  it('is counted in full, and named up to the third', async () => {
    const { east, balance, transfer } = await setup();
    at(at12);
    for (let i = 1; i <= 5; i += 1) await transfer(String(i));
    at14();
    const [asked] = (await balance(east, '300', ago(3 * HOUR))).body.moved;
    expect(asked).toMatchObject({ together: '315', more: 2 });
    expect(asked.since.map((s: { amount: string }) => s.amount)).toEqual(['5', '4', '3']);
  });

  it('is the balance alone for a Transfer, with what was typed there', async () => {
    const { east, balance, transfer, inflow } = await setup();
    at(at12);
    await balance(east, '950');
    await inflow('20', { accountId: east });
    at14();
    const [asked] = (await transfer('50', ago(3 * HOUR))).body.moved;
    expect(asked).toMatchObject({ balance: '970', together: '1020', more: 0 });
    expect(asked.since).toMatchObject([{ kind: 'balance', amount: '950', name: null }]);
  });

  it('is asked about in a Transfer also when the balance is dated back', async () => {
    const { east, balance, transfer, held } = await setup();
    at(at12);
    await balance(east, '950', { recordedAt: '2026-11-28T09:00:00.000Z' });
    at14();
    expect((await transfer('50', ago(3 * HOUR))).body.code).toBe('balance_written_since');
    expect(await held(east)).toBe('950');
  });
});

describe('a record the person knew of, changed since', () => {
  const known = async () => {
    const all = await setup();
    const paid = (await all.inflow('50', { accountId: all.east })).body.id as string;
    const moved = (await all.transfer('30')).body.id as string;
    return { ...all, paid, moved, press: Date.parse('2026-11-28T11:00:00.000Z') };
  };
  const at13 = () => at('2026-11-28T13:00:00.000Z');

  it('has no sum worked out for it, for what it was is not kept: a Transfer', async () => {
    const { east, west, balance, change, moved, held } = await known();
    at13();
    expect(await change(`/transfers/${moved}`, { amountSent: '300' })).toBe(200);
    for (const [id, now, amount] of [
      [east, '1250', '300'],
      [west, '200', '-300'],
    ] as const) {
      const late = await balance(id, '940', ago(2 * HOUR));
      expect(late.body).toMatchObject({
        code: 'balance_moved',
        moved: [{ accountId: id, balance: now, together: null, more: 0 }],
      });
      expect(late.body.moved[0].since).toMatchObject([
        { kind: 'transfer', edited: true, amount, cameAt: expect.stringMatching(/T13:00:00/) },
      ]);
      expect(await held(id)).toBe(now);
    }
  });

  it('has none for an Inflow either, nor for one that was put on the Account', async () => {
    const { east, west, balance, inflow, change } = await known();
    const paid = (await inflow('50', { accountId: east })).body.id;
    const loose = (await inflow('70')).body.id;
    at13();
    expect(await change(`/inflows/${paid}`, { amount: '60' })).toBe(200);
    expect(await change(`/inflows/${loose}`, { accountId: west })).toBe(200);
    expect((await balance(east, '940', ago(2 * HOUR))).body.moved).toMatchObject([
      { balance: '1040', together: null, since: [{ kind: 'inflow', edited: true, amount: '60' }] },
    ]);
    expect((await balance(west, '940', ago(2 * HOUR))).body.moved).toMatchObject([
      { balance: '540', together: null, since: [{ kind: 'inflow', edited: true, amount: '70' }] },
    ]);
  });

  it('counts as one that came when it came since', async () => {
    const { east, balance, transfer, change } = await known();
    at('2026-11-28T12:00:00.000Z');
    const { body } = await transfer('50');
    at13();
    await change(`/transfers/${body.id}`, { amountSent: '55' });
    expect((await balance(east, '300', ago(2 * HOUR))).body.moved).toMatchObject([
      { together: '355', since: [{ edited: false, amount: '55' }] },
    ]);
  });

  it('is asked about anew when it is changed under the question', async () => {
    const { east, balance, transfer, change } = await known();
    at('2026-11-28T12:00:00.000Z');
    const { body } = await transfer('50');
    const [asked] = (await balance(east, '300', ago(HOUR))).body.moved;
    const over = [{ accountId: east, entryId: asked.entryId }];
    at13();
    await change(`/transfers/${body.id}`, { amountSent: '55' });
    const answered = await balance(east, '350', { written: { ago: 30 * MINUTE, over } });
    expect(answered.body.moved).toMatchObject([{ balance: '1035', together: null }]);
  });
});

describe('a change of the same device that had no answer yet', () => {
  const changed = async () => {
    const all = await setup();
    const paid = (await all.inflow('50', { accountId: all.east })).body.id as string;
    const loose = (await all.inflow('70')).body.id as string;
    at('2026-11-28T13:00:00.000Z');
    const written = (...edits: object[]) => ({ written: { ago: 2 * HOUR, edits } });
    return { ...all, paid, loose, written };
  };

  it('is no news to it: an amount, an Account given to an Inflow, a Transfer', async () => {
    const { east, west, balance, transfer, change, paid, loose, written, held } = await changed();
    await change(`/inflows/${paid}`, { amount: '60' });
    const more = { id: paid, moves: { [east]: '60.00' } };
    expect((await balance(east, '300', written(more))).status).toBe(201);
    await change(`/inflows/${loose}`, { accountId: west });
    expect(
      (await balance(west, '310', written({ id: loose, moves: { [west]: '70' } }))).status,
    ).toBe(201);
    at('2026-11-28T14:00:00.000Z');
    const { id } = (await transfer('5')).body;
    at('2026-11-28T16:00:01.000Z');
    await change(`/transfers/${id}`, { amountSent: '6' });
    const moves = { [west]: '-6', [east]: '6' };
    expect((await balance(west, '320', written({ id, moves }))).status).toBe(201);
    expect((await balance(east, '330', written({ id, moves }))).status).toBe(201);
    expect([await held(east), await held(west)]).toEqual(['330', '320']);
  });

  it('is told from what somebody else has made of the same record', async () => {
    const { east, balance, change, paid, written, held } = await changed();
    /* Theirs was the note alone, and it has gone out over another amount. */
    await change(`/inflows/${paid}`, { amount: '500' });
    await change(`/inflows/${paid}`, { note: 'mine' });
    const late = await balance(east, '300', written({ id: paid, moves: { [east]: '50' } }));
    expect(late.body.moved).toMatchObject([{ balance: '1400', together: null }]);
    /* It was taken off the Account in theirs, and somebody has put it back. */
    expect((await balance(east, '300', written({ id: paid, moves: {} }))).status).toBe(409);
    expect(await held(east)).toBe('1400');
  });

  it('is any of the changes it has made, for the later one may have been refused', async () => {
    const { east, balance, change, paid, written } = await changed();
    await change(`/inflows/${paid}`, { amount: '60' });
    const first = { id: paid, moves: { [east]: '60' } };
    const refused = { id: paid, moves: { [east]: '70' } };
    expect((await balance(east, '300', written(refused))).status).toBe(409);
    expect((await balance(east, '300', written(first, refused))).status).toBe(201);
  });

  it('is known by the record alone from an app that did not keep what it leaves', async () => {
    const { east, balance, change, paid, written } = await changed();
    await change(`/inflows/${paid}`, { amount: '60' });
    expect((await balance(east, '300', written({ id: paid }))).status).toBe(201);
  });
});

type Setup = Awaited<ReturnType<typeof setup>>;
describe('a write of the same device, changed elsewhere after it', () => {
  /** The device writes one record and an hour later a balance, and names the first with it. */
  const own = async (write: (all: Setup) => ReturnType<Setup['transfer']>) => {
    const all = await setup();
    at('2026-11-28T12:00:00.000Z');
    const { body, key } = await write(all);
    at('2026-11-28T13:00:00.000Z');
    const typed = (id: string, amount: string, more: object = {}) =>
      all.balance(id, amount, { written: { ago: HOUR / 2, after: [key], ...more } });
    const change = async (path: string, to: object) =>
      expect(await all.change(`${path}/${body.id}`, to)).toBe(200);
    return { ...all, id: body.id as string, typed, change };
  };
  const moved = () => own((all) => all.transfer('50', { amountReceived: '49.5', ...ago(0) }));
  const paid = () => own((all) => all.inflow('20', { accountId: all.east, ...ago(0) }));

  it('is asked about: a Transfer, on either of its Accounts', async () => {
    const { east, west, change, typed, held } = await moved();
    await change('/transfers', { amountSent: '500', amountReceived: '495' });
    for (const [id, now, amount] of [
      [east, '1395', '495'],
      [west, '0', '-500'],
    ] as const) {
      const late = await typed(id, '440');
      expect(late.status).toBe(409);
      expect(late.body.moved).toMatchObject([
        { accountId: id, balance: now, together: null, since: [{ edited: true, amount }] },
      ]);
      expect(await held(id)).toBe(now);
    }
  });

  it('is asked about only where the amount is another now', async () => {
    const { east, west, change, typed } = await moved();
    await change('/transfers', { amountSent: '50.00', amountReceived: '48' });
    expect((await typed(west, '440')).status).toBe(201);
    expect((await typed(east, '940')).status).toBe(409);
  });

  it('is asked about: an Inflow, of another amount or put on another Account', async () => {
    const { east, west, change, typed, held } = await paid();
    await change('/inflows', { amount: '200' });
    expect((await typed(east, '940')).body.moved).toMatchObject([
      { balance: '1100', together: null, since: [{ kind: 'inflow', edited: true }] },
    ]);
    await change('/inflows', { amount: '20', accountId: west });
    expect((await typed(west, '440')).body.moved).toMatchObject([
      { balance: '520', together: null, since: [{ kind: 'inflow', edited: true }] },
    ]);
    expect(await held(west)).toBe('520');
  });

  it('is asked about as well when the device had no answer to it', async () => {
    const { east, balance, transfer, change, held } = await setup();
    at('2026-11-28T12:00:00.000Z');
    const lost = await transfer('50', ago(MINUTE));
    expect(await change(`/transfers/${lost.body.id}`, { amountSent: '500' })).toBe(200);
    /* It is sent again, and gets the answer it had missed. */
    const again = await transfer('50', ago(2 * MINUTE), lost.key);
    expect([again.replayed, again.body.amountSent]).toEqual(['true', '50']);
    /* It was typed before any of it had reached the server. */
    const late = await balance(east, '940', ago(MINUTE / 2, [lost.key]));
    expect(late.body.moved).toMatchObject([
      { balance: '1400', together: null, since: [{ edited: true, amount: '500' }] },
    ]);
    expect(await held(east)).toBe('1400');
  });

  it('is not asked about when the amount is what it was', async () => {
    const { west, change, typed } = await moved();
    await change('/transfers', { amountSent: '50', amountReceived: '49.5', note: 'theirs' });
    expect((await typed(west, '440')).status).toBe(201);
  });

  it('is not asked about when it has changed the Transfer itself', async () => {
    const { east, west, id, change, typed } = await moved();
    await change('/transfers', { amountSent: '60', amountReceived: '59' });
    const edits = [{ id, moves: { [west]: '-60', [east]: '59' } }];
    expect((await typed(east, '940', { edits })).status).toBe(201);
    expect((await typed(west, '430', { edits })).status).toBe(201);
  });

  it('is not asked about when it has changed the Inflow itself', async () => {
    const { east, id, change, typed } = await paid();
    await change('/inflows', { amount: '25' });
    const edits = [{ id, moves: { [east]: '25' } }];
    expect((await typed(east, '940', { edits })).status).toBe(201);
  });
});

describe('an Account that is left with no balance', () => {
  it('is asked about, not written to, when what was shown is gone', async () => {
    const { app, send, west, balance, held } = await setup();
    const bare = (
      await send('/accounts', {
        name: 'Bare',
        bank: 'Kapital',
        country: 'UZ',
        kind: 'bank_account',
        isSpending: false,
        currency: 'USD',
      })
    ).body.id as string;
    at('2026-11-28T12:00:00.000Z');
    const { body: gone } = await send('/transfers', {
      fromAccountId: west,
      toAccountId: bare,
      amountSent: '50',
    });
    const [asked] = (await balance(bare, '300', ago(HOUR))).body.moved;
    expect(asked.together).toBe('350');
    await authed(app, 'DELETE', `/transfers/${gone.id}`);
    const over = [{ accountId: bare, entryId: asked.entryId }];
    const answered = await balance(bare, '350', { written: { ago: 0, over } });
    expect(answered.body.moved).toEqual([
      { accountId: bare, balance: '0', together: null, entryId: null, since: [], more: 0 },
    ]);
    expect(await held(bare)).toBeNull();
  });
});

describe('what the device says of the time', () => {
  it('never dates a write in the future, nor further back than one may wait', async () => {
    const { east, west, balance, newest } = await setup();
    expect((await balance(east, '300', ago(-DAY))).status).toBe(201);
    expect((await newest(east)).recordedAt).toBe('2026-11-28T10:00:01.000Z');
    at('2027-01-05T10:00:00.000Z');
    expect((await balance(east, '310', ago(30 * DAY))).status).toBe(201);
    expect((await newest(east)).recordedAt).toBe('2026-12-06T10:00:00.000Z');
    /* It claims a day before the last entry, and is asked about; answered, it is dated now. */
    expect((await balance(west, '310', ago(400 * DAY))).body.code).toBe('balance_moved');
    expect((await balance(west, '320', ago(36 * DAY))).status).toBe(201);
    expect((await newest(west)).recordedAt).toBe('2027-01-05T10:00:00.000Z');
  });

  it.each([
    ['no age', { after: [] }],
    ['an age that is no number', { ago: 'an hour' }],
    ['keys that are no keys', { ago: 0, after: ['x'] }],
    ['not an object', 7],
  ])('is let go of when it makes no sense: %s', async (_what, written) => {
    const { east, balance, transfer, newest } = await setup();
    at('2026-11-28T12:00:00.000Z');
    await transfer('50');
    expect((await balance(east, '300', { written })).status).toBe(201);
    expect((await newest(east)).recordedAt).toBe('2026-11-28T12:00:00.000Z');
  });

  it('is not asked of an app that says nothing: it is written as it always was', async () => {
    const { east, balance, transfer, held } = await setup();
    at('2026-11-28T12:00:00.000Z');
    await transfer('50');
    expect((await balance(east, '300')).status).toBe(201);
    expect(await held(east)).toBe('300');
  });

  it('is no part of the key: a repeat with another age gets the first answer', async () => {
    const { east, balance, transfer, inflow } = await setup();
    const first = await balance(east, '300', ago(0));
    const paid = await inflow('5', { accountId: east, ...ago(0) });
    const moved = await transfer('5', ago(0));
    at('2026-11-28T12:00:00.000Z');
    const more = ago(2 * HOUR, [randomUUID()]);
    for (const [again, before] of [
      [await balance(east, '300', more, first.key), first],
      [await inflow('5', { accountId: east, ...more }, paid.key), paid],
      [await transfer('5', more, moved.key), moved],
      /* The first try went to an API that knew no age, or came from an app that did not. */
      [await balance(east, '300', {}, first.key), first],
    ] as const) {
      expect([again.status, again.replayed]).toEqual([201, 'true']);
      expect(again.body).toEqual(before.body);
    }
  });
});
