import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, effectScope } from 'vue';
import {
  QueryClient,
  VueQueryPlugin,
  dehydrate,
  hydrate,
  onlineManager,
  type DehydratedState,
  type MutationKey,
} from '@tanstack/vue-query';
import { registerOfflineWrites } from '../src/app/offline-writes.js';
import { defaultQueryOptions } from '../src/app/query.js';
import { createApiClient } from '../src/shared/api/client.js';
import { lateAnswers } from '../src/shared/api/late-answers.js';
import {
  answerMoved,
  retryUnsaved,
  UNSAVED_KEY,
  unsavedWrites,
  watchUnsavedWrites,
  type UnsavedWrite,
} from '../src/shared/api/unsaved-writes.js';
import { API_KEY } from '../src/shared/api/use-api.js';
import { madeAfter } from '../src/shared/api/written.js';
import { PENDING_IDS_KEY, pendingId } from '../src/shared/api/pending-ids.js';
import { useRecordBalance } from '../src/modules/accounts/application/use-record-balance.js';
import { EDIT_BALANCE_KEY, RECORD_BALANCE_KEY } from '../src/modules/accounts/offline.js';
import { useCreateInflow } from '../src/modules/income/application/use-inflow-mutations.js';
import {
  CREATE_INFLOW_KEY,
  DELETE_INFLOW_KEY,
  UPDATE_INFLOW_KEY,
} from '../src/modules/income/offline.js';
import { useCreateTransfer } from '../src/modules/transfers/application/use-transfer-mutations.js';
import { CREATE_TRANSFER_KEY, UPDATE_TRANSFER_KEY } from '../src/modules/transfers/offline.js';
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
const came = (amount: string) => ({
  kind: 'transfer' as const,
  edited: false,
  amount,
  name: 'West',
  cameAt: '2026-12-10T11:00:00.000Z',
  recordedAt: '2026-12-10T11:00:00.000Z',
  receivedOn: null,
});
const moved = [
  {
    accountId: EAST,
    balance: '950',
    together: '350',
    entryId: SHOWN,
    since: [came('50')],
    more: 0,
  },
];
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

  it.each([
    ['a balance', RECORD_BALANCE_KEY, balance],
    ['a transfer', CREATE_TRANSFER_KEY, transfer],
    ['an inflow', CREATE_INFLOW_KEY, inflow],
  ])('is counted for %s as it goes out, and not before the wait for a session', async (...row) => {
    const [, key, vars] = row;
    const token = `x.${btoa(JSON.stringify({ sub: OWNER }))}.x`;
    const bodies: unknown[] = [];
    vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      expect(Object.keys(init)).not.toContain('bodyNow');
      return recorded(path);
    });
    const qc = new QueryClient({ defaultOptions: defaultQueryOptions });
    clients.push(qc);
    const client = createApiClient('', async () => {
      /* The phone has slept while the session was renewed. */
      later(3 * 60 * MINUTE);
      return token;
    });
    registerOfflineWrites(qc, client, () => OWNER);
    press(qc, key, vars);
    await over(qc);
    vi.unstubAllGlobals();
    expect(bodies).toEqual([{ ...vars.input, written: { ago: 3 * 60 * MINUTE } }]);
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
    expect(madeAfter(qc, scope)).toEqual({ after: [] });
    onlineManager.setOnline(false);
    press(qc, CREATE_TRANSFER_KEY, transfer);
    await parked(qc);
    expect(madeAfter(qc, scope)).toEqual({ after: [KEY] });
    expect(madeAfter(qc, { id: 'another' })).toEqual({ after: [] });
  });

  const EDITED = '55555555-5555-4555-8555-555555555555';
  const edit = (more: object = {}) => ({ id: EDITED, input: { amount: '60' }, ...more });

  it('is every inflow and transfer changed with no answer yet, and what the change leaves', async () => {
    const qc = app();
    onlineManager.setOnline(false);
    press(qc, UPDATE_INFLOW_KEY, { ...edit({ moves: { [EAST]: '60' } }), accountIds: [EAST] });
    press(qc, UPDATE_INFLOW_KEY, { ...edit({ moves: { [EAST]: '61' } }), accountIds: [EAST] });
    press(qc, UPDATE_TRANSFER_KEY, { ...edit(), id: SOURCE });
    /* A deletion leaves nothing for the server to find, a balance is changed where it stands. */
    press(qc, DELETE_INFLOW_KEY, { id: OTHER_KEY, accountIds: [EAST] });
    press(qc, EDIT_BALANCE_KEY, { accountId: EAST, entryId: SHOWN, input: { amount: '1' } });
    await parked(qc, 5);
    expect(madeAfter(qc, scope)).toEqual({
      after: [],
      edits: [
        { id: EDITED, moves: { [EAST]: '60' } },
        { id: EDITED, moves: { [EAST]: '61' } },
        { id: SOURCE },
      ],
    });
  });

  it('says nothing of what a change leaves once it goes out over somebody else’s', async () => {
    const record = `inflows/${EDITED}`;
    const qc = listed({
      ...card(UPDATE_INFLOW_KEY, {
        ...edit({ moves: { [EAST]: '60' } }),
        accountIds: [EAST],
        edit: { record, at: NOON - DAY, base: '7', known: [{ amount: '50' }] },
      }),
      moved: undefined,
      changed: { now: { amount: '80', version: '8' }, mine: { amount: '60' } },
    } as unknown as UnsavedWrite);
    onlineManager.setOnline(false);
    void retryUnsaved(qc, 'w');
    await parked(qc);
    /* The other device may have moved it to another Account, and the sum is not theirs alone. */
    expect(madeAfter(qc, scope)).toEqual({ after: [], edits: [{ id: EDITED }] });
  });

  it('is named by what the server has made of a row it had not seen then', async () => {
    const qc = app();
    qc.setQueryData(PENDING_IDS_KEY, { [pendingId(KEY)]: EDITED });
    const edits = [
      { id: pendingId(KEY), moves: { [EAST]: '60' } },
      { id: pendingId(OTHER_KEY) },
      { id: 'optimistic-1' },
    ];
    press(qc, RECORD_BALANCE_KEY, { ...balance, after: [], edits });
    await over(qc);
    expect(sent[0]?.body.written).toEqual({
      ago: 0,
      edits: [{ id: EDITED, moves: { [EAST]: '60' } }],
    });
  });

  it('is all that lies before it in the queue of a release that kept nothing', async () => {
    const qc = app();
    onlineManager.setOnline(false);
    for (const [key, vars] of [
      [CREATE_TRANSFER_KEY, { ...transfer, idempotencyKey: OTHER_KEY }],
      [RECORD_BALANCE_KEY, balance],
      [CREATE_INFLOW_KEY, { ...inflow, idempotencyKey: SOURCE }],
    ] as const) {
      press(qc, key, vars);
      await new Promise((r) => setTimeout(r));
      later(MINUTE);
    }
    await parked(qc, 3);
    onlineManager.setOnline(true);
    await over(qc);
    expect(sent.map((s) => (s.body.written as { after?: string[] }).after)).toEqual([
      undefined,
      [OTHER_KEY],
      [OTHER_KEY, KEY],
    ]);
  });

  it.each([
    ['a balance', () => useRecordBalance().record(EAST, { amount: '300' })],
    ['a transfer', () => useCreateTransfer().create(transfer.input)],
    ['an inflow', () => useCreateInflow().create(inflow.input)],
  ] as [string, () => Promise<unknown>][])('is kept by %s from the press', async (_what, make) => {
    const qc = app();
    onlineManager.setOnline(false);
    press(qc, CREATE_TRANSFER_KEY, { ...transfer, idempotencyKey: OTHER_KEY });
    press(qc, UPDATE_INFLOW_KEY, { ...edit({ moves: {} }), accountIds: [EAST] });
    await parked(qc, 2);
    const scope = effectScope();
    const host = createApp({});
    host.use(VueQueryPlugin, { queryClient: qc });
    host.provide(API_KEY, { fetch: () => Promise.reject(new TypeError('Failed to fetch')) });
    const outcome = host.runWithContext(() => scope.run(make));
    expect(await outcome).toBe('parked');
    scope.stop();
    expect(all(qc).at(-1)?.state.variables).toMatchObject({
      after: [OTHER_KEY],
      edits: [{ id: EDITED, moves: {} }],
    });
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

  const again = (since: string[], together: string | null, more = 0) => {
    const anew = [{ ...moved[0]!, balance: '970', together, since: since.map(came), more }];
    answer = () => json({ code: 'balance_moved', message: '', moved: anew }, 409);
    return anew;
  };

  it('is asked anew about what has come since, when that was counted', async () => {
    const qc = listed(card(RECORD_BALANCE_KEY, balance));
    const anew = again(['20'], '320');
    await expect(answerMoved(qc, 'w', 'typed')).rejects.toThrow();
    expect(unsavedWrites(qc)).toEqual([
      expect.objectContaining({ id: 'w', moved: anew, madeAt: NOON - 3 * DAY, refusedAt: NOON }),
    ]);
    expect(unsavedWrites(qc)[0]?.variables).toMatchObject({ input: { amount: '300' } });
  });

  it('shows what they typed and all that has come, when it was not', async () => {
    const qc = listed(card(RECORD_BALANCE_KEY, balance));
    const typed = () => (unsavedWrites(qc)[0]?.variables as typeof balance).input.amount;
    const told = () => unsavedWrites(qc)[0]?.moved?.[0];
    again(['20'], '370');
    await expect(answerMoved(qc, 'w', 'together')).rejects.toThrow();
    expect(sent.at(-1)?.body.amount).toBe('350');
    expect(typed()).toBe('300');
    expect(told()).toMatchObject({ together: '370', since: [came('20'), came('50')], more: 0 });

    /* And again: three are named, the newest first, and the rest are counted. */
    again(['4', '3'], '377', 1);
    await expect(answerMoved(qc, 'w', 'together')).rejects.toThrow();
    expect(sent.at(-1)?.body.amount).toBe('370');
    expect(typed()).toBe('300');
    expect(told()?.since.map((s) => s.amount)).toEqual(['4', '3', '20']);
    expect(told()?.more).toBe(2);

    answer = recorded;
    await answerMoved(qc, 'w', 'typed');
    expect(sent.at(-1)?.body.amount).toBe('300');
    expect(unsavedWrites(qc)).toEqual([]);
  });

  it('is answered about nothing that is there no more', async () => {
    const write = card(RECORD_BALANCE_KEY, balance);
    const qc = listed({ ...write, moved: [{ ...moved[0]!, together: null, entryId: null }] });
    await answerMoved(qc, 'w', 'typed');
    expect(sent[0]?.body.written).toEqual({ ago: MINUTE, over: [] });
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
