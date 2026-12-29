import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  QueryClient,
  dehydrate,
  hydrate,
  onlineManager,
  type DehydratedState,
  type MutationKey,
} from '@tanstack/vue-query';
import { registerOfflineWrites } from '../src/app/offline-writes.js';
import { defaultQueryOptions } from '../src/app/query.js';
import { lateAnswers } from '../src/shared/api/late-answers.js';
import {
  answerMoved,
  retryUnsaved,
  UNSAVED_KEY,
  unsavedWrites,
  watchUnsavedWrites,
  type UnsavedWrite,
} from '../src/shared/api/unsaved-writes.js';
import { madeAfter } from '../src/shared/api/written.js';
import { RECORD_BALANCE_KEY } from '../src/modules/accounts/offline.js';
import { CREATE_INFLOW_KEY } from '../src/modules/income/offline.js';
import { CREATE_TRANSFER_KEY } from '../src/modules/transfers/offline.js';
import { inflowDto } from './fixtures/income.js';

/*
 * A create that moves a balance says how long ago it was made and what of its own queue
 * it was made after, and the server asks before it goes over money that has moved
 * since (ADR 0008). Here is what the web says and what it makes of the answer.
 */
const OWNER = '99999999-9999-4999-8999-999999999999';
const EAST = '11111111-1111-4111-8111-111111111111';
const WEST = '33333333-3333-4333-8333-333333333333';
const SHOWN = '44444444-4444-4444-8444-444444444444';
const SOURCE = '66666666-6666-4666-8666-666666666666';
const KEY = '0f8d3c1e-5b7a-4c2d-9e6f-1a2b3c4d5e6f';
const OTHER_KEY = '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const NOON = Date.parse('2026-12-10T12:00:00.000Z');
const MINUTE = 60_000;
const DAY = 1440 * MINUTE;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const moved = [{ accountId: EAST, balance: '950', together: '350', entryId: SHOWN }];
const refusal = (code = 'balance_moved') => json({ code, message: '', moved }, 409);

/** What each address makes, as the contract has it: another answer is no answer to the client. */
const made: Record<string, object> = {
  [`/accounts/${EAST}/balances`]: {
    id: SHOWN,
    version: '1',
    accountId: EAST,
    amount: '300',
    recordedAt: '2026-12-10T12:00:00.000Z',
    origin: 'manual',
    transferId: null,
    inflowId: null,
    note: null,
  },
  '/transfers': {
    id: SHOWN,
    version: '1',
    fromAccountId: WEST,
    toAccountId: EAST,
    amountSent: '50',
    amountReceived: '50',
    occurredAt: '2026-12-10T12:00:00.000Z',
    note: null,
    realisedRate: null,
    fee: '0',
  },
  '/inflows': { ...inflowDto, version: '1', closedMonth: null },
};
const recorded = (path: string) => json(made[path], 201);

let answer: (path: string) => Response | Promise<Response>;
let sent: { path: string; key: string | null; body: Record<string, unknown> }[];
const clients: QueryClient[] = [];
function app(): QueryClient {
  const qc = new QueryClient({
    defaultOptions: {
      ...defaultQueryOptions,
      mutations: { ...defaultQueryOptions.mutations, retryDelay: 0 },
    },
  });
  qc.mount();
  clients.push(qc);
  const fetch = async (path: string, init?: RequestInit) => {
    if (!onlineManager.isOnline()) throw new TypeError('Failed to fetch');
    if (init?.method !== 'POST') return json([]);
    sent.push({
      path,
      key: new Headers(init.headers).get('idempotency-key'),
      body: JSON.parse(String(init.body)) as Record<string, unknown>,
    });
    return answer(path);
  };
  registerOfflineWrites(qc, { fetch }, () => OWNER);
  watchUnsavedWrites(qc, () => OWNER);
  return qc;
}
const press = (qc: QueryClient, key: MutationKey, vars: object) =>
  void qc
    .getMutationCache()
    .build(qc, { mutationKey: key })
    .execute({ ownerId: OWNER, ...vars })
    .catch(() => undefined);
async function until(done: () => boolean, what: string) {
  for (let i = 0; i < 400; i++) {
    if (done()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error(`Never happened: ${what}`);
}
const all = (qc: QueryClient) => qc.getMutationCache().getAll();
const parked = (qc: QueryClient, count = 1) =>
  until(() => all(qc).filter((m) => m.state.isPaused).length >= count, `${count} parked`);
const over = (qc: QueryClient) =>
  until(() => all(qc).every((m) => m.state.status !== 'pending'), 'everything is answered');
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

const balance = { id: EAST, input: { amount: '300', note: null }, idempotencyKey: KEY };
const transfer = {
  input: { fromAccountId: WEST, toAccountId: EAST, amountSent: '50', amountReceived: '50' },
  idempotencyKey: KEY,
};
const inflow = {
  input: { incomeSourceId: SOURCE, amount: '200', accountId: EAST, creditedAmount: '200' },
  idempotencyKey: KEY,
};
const card = (mutationKey: readonly string[], variables: object, code = 'balance_moved') =>
  ({
    id: 'w',
    mutationKey,
    variables: { ownerId: OWNER, ...variables },
    status: 409,
    code,
    moved,
    madeAt: NOON - 3 * DAY,
    refusedAt: NOON - MINUTE,
  }) as UnsavedWrite;
const listed = (write: UnsavedWrite) => {
  const qc = app();
  qc.setQueryData(UNSAVED_KEY, [write]);
  return qc;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOON });
  sent = [];
  answer = recorded;
  lateAnswers.value = [];
});
afterEach(() => {
  onlineManager.setOnline(true);
  for (const qc of clients.splice(0)) qc.unmount();
  vi.useRealTimers();
});

describe('how long ago it was made', () => {
  it.each([
    ['a balance', RECORD_BALANCE_KEY, balance],
    ['a transfer', CREATE_TRANSFER_KEY, transfer],
    ['an inflow', CREATE_INFLOW_KEY, inflow],
  ])('is said of %s that waited for a connection', async (_what, key, vars) => {
    const qc = app();
    onlineManager.setOnline(false);
    press(qc, key, vars);
    await parked(qc);
    later(2 * DAY);
    onlineManager.setOnline(true);
    await over(qc);
    expect(sent.at(-1)?.body).toEqual({ ...vars.input, written: { ago: 2 * DAY } });
  });

  it('is counted anew at every try, not kept from the first', async () => {
    const qc = app();
    let tries = 0;
    answer = (path) => {
      later(MINUTE);
      if (++tries === 1) throw new TypeError('Failed to fetch');
      return recorded(path);
    };
    press(qc, RECORD_BALANCE_KEY, balance);
    await over(qc);
    expect(sent.map((s) => s.body.written)).toEqual([{ ago: 0 }, { ago: MINUTE }]);
  });

  it('is a whole number on any clock, for the server takes no other', async () => {
    const qc = app();
    let reads = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => NOON + ++reads * 0.3701);
    press(qc, RECORD_BALANCE_KEY, balance);
    await over(qc);
    vi.mocked(Date.now).mockRestore();
    expect(Number.isInteger((sent[0]?.body.written as { ago: number }).ago)).toBe(true);
  });

  it('is counted from the press over a restart, also of a write an older release has parked', async () => {
    const before = app();
    onlineManager.setOnline(false);
    press(before, RECORD_BALANCE_KEY, balance);
    await parked(before);
    const stored = JSON.parse(JSON.stringify(dehydrate(before))) as DehydratedState;
    clients.splice(0).forEach((qc) => qc.unmount());
    later(DAY);
    const after = app();
    hydrate(after, stored);
    onlineManager.setOnline(true);
    void after.resumePausedMutations();
    await until(() => sent.length > 0, 'it is sent');
    expect(sent[0]?.body.written).toEqual({ ago: DAY });
  });

  it('is counted from the first press when it is sent again from the list', async () => {
    const qc = listed({ ...card(CREATE_TRANSFER_KEY, transfer, 'x'), moved: undefined });
    await retryUnsaved(qc, 'w');
    expect(sent[0]?.body).toEqual({ ...transfer.input, written: { ago: 3 * DAY } });
  });
});

describe('what of the queue it was made after', () => {
  const scope = { id: 'journal' };

  it('is every create that has no answer yet, and nothing that has one', async () => {
    const qc = app();
    press(qc, CREATE_TRANSFER_KEY, { ...transfer, idempotencyKey: OTHER_KEY });
    await over(qc);
    expect(madeAfter(qc, scope)).toEqual({});
    onlineManager.setOnline(false);
    press(qc, CREATE_TRANSFER_KEY, transfer);
    await parked(qc);
    expect(madeAfter(qc, scope)).toEqual({ after: [KEY] });
    expect(madeAfter(qc, { id: 'another' })).toEqual({});
  });

  it('is sent with it', async () => {
    const qc = app();
    press(qc, RECORD_BALANCE_KEY, { ...balance, after: [OTHER_KEY] });
    await over(qc);
    expect(sent[0]?.body.written).toEqual({ ago: 0, after: [OTHER_KEY] });
  });
});

describe('a question of the server about a balance', () => {
  const balances = `/accounts/${EAST}/balances`;

  it('is kept with the write, numbers and all', async () => {
    const qc = app();
    answer = () => refusal();
    onlineManager.setOnline(false);
    press(qc, RECORD_BALANCE_KEY, balance);
    await parked(qc);
    onlineManager.setOnline(true);
    await over(qc);
    expect(unsavedWrites(qc)).toEqual([
      expect.objectContaining({ code: 'balance_moved', status: 409, moved, madeAt: NOON }),
    ]);
  });

  const said = { ago: MINUTE, over: [{ accountId: EAST, entryId: SHOWN }] };
  it.each([
    ['together', '350'],
    ['typed', '300'],
  ] as const)('is answered with the balance %s, as of the question', async (choice, amount) => {
    const input = { ...balance.input, recordedAt: '2026-12-07T10:00:00.000Z' };
    const qc = listed(card(RECORD_BALANCE_KEY, { ...balance, input, after: [OTHER_KEY] }));
    await answerMoved(qc, 'w', choice);
    expect(sent).toEqual([
      {
        path: balances,
        key: KEY,
        body: { amount, note: null, written: { ...said, after: [OTHER_KEY] } },
      },
    ]);
    expect(unsavedWrites(qc)).toEqual([]);
  });

  it('is answered by recording a transfer over the balance as it is', async () => {
    const qc = listed(card(CREATE_TRANSFER_KEY, transfer, 'balance_written_since'));
    await answerMoved(qc, 'w', 'typed');
    expect(sent[0]?.body).toEqual({ ...transfer.input, written: said });
  });

  it('is answered by leaving an inflow off the account, on the day it was typed', async () => {
    const vars = { ...inflow, answer: { at: NOON, over: said.over } };
    const qc = listed(card(CREATE_INFLOW_KEY, vars, 'balance_written_since'));
    await answerMoved(qc, 'w', 'apart');
    expect(sent[0]).toEqual({
      path: '/inflows',
      key: KEY,
      body: { incomeSourceId: SOURCE, amount: '200', written: { ago: 3 * DAY } },
    });
  });

  it('keeps the answer when its own reply is lost, and sends the same again', async () => {
    const qc = listed(card(RECORD_BALANCE_KEY, balance));
    answer = () => {
      throw new TypeError('Failed to fetch');
    };
    await answerMoved(qc, 'w', 'together').catch(() => undefined);
    const [lost] = unsavedWrites(qc);
    expect(lost).toMatchObject({ id: 'w', code: 'network' });
    expect(lost?.moved).toBeUndefined();
    answer = recorded;
    later(MINUTE);
    await retryUnsaved(qc, 'w');
    expect(sent.at(-1)).toEqual({
      path: balances,
      key: KEY,
      body: { amount: '350', note: null, written: { ...said, ago: 2 * MINUTE } },
    });
  });

  it('is asked anew, with the new numbers, when the balance has moved again', async () => {
    const qc = listed(card(RECORD_BALANCE_KEY, balance));
    const anew = [{ ...moved[0], balance: '970', together: '370' }];
    answer = () => json({ code: 'balance_moved', message: '', moved: anew }, 409);
    await expect(answerMoved(qc, 'w', 'together')).rejects.toThrow();
    expect(unsavedWrites(qc)).toEqual([
      expect.objectContaining({ id: 'w', moved: anew, madeAt: NOON - 3 * DAY, refusedAt: NOON }),
    ]);
  });
});

describe('an inflow that went into a closed month with nobody waiting', () => {
  const waited = async (closedMonth: string | null) => {
    const qc = app();
    answer = () => json({ ...made['/inflows'], closedMonth }, 201);
    onlineManager.setOnline(false);
    press(qc, CREATE_INFLOW_KEY, { ...inflow, input: { incomeSourceId: SOURCE, amount: '200' } });
    await parked(qc);
    onlineManager.setOnline(true);
    await over(qc);
    return lateAnswers.value;
  };

  it('is told of, for the person has seen that month closed', async () => {
    expect(await waited('2026-11')).toEqual([{ kind: 'inflow', closedMonth: '2026-11' }]);
  });
  it('is not told of when no closed month has changed', async () => {
    expect(await waited(null)).toEqual([]);
  });
});
