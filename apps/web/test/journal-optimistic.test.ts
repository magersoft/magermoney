import { afterEach, describe, expect, it } from 'vitest';
import { QueryClient, type MutationKey } from '@tanstack/vue-query';
import type { AccountDto, BalanceEntryDto, InflowDto, TransferDto } from '@magermoney/contracts';
import { defaultQueryOptions } from '../src/app/query.js';
import type { ApiClient } from '../src/shared/api/client.js';
import { pendingId } from '../src/shared/api/pending-ids.js';
import {
  ACCOUNTS_KEY,
  balancesKey,
  DELETE_BALANCE_KEY,
  EDIT_BALANCE_KEY,
  RECORD_BALANCE_KEY,
  registerAccountMutations,
} from '../src/modules/accounts/offline.js';
import {
  CREATE_INFLOW_KEY,
  DELETE_INFLOW_KEY,
  inflowsKey,
  registerIncomeMutations,
  UPDATE_INFLOW_KEY,
} from '../src/modules/income/offline.js';
import {
  DELETE_TRANSFER_KEY,
  registerTransferMutations,
  TRANSFERS_KEY,
  UPDATE_TRANSFER_KEY,
} from '../src/modules/transfers/offline.js';
import { INFLOW_ID, inflowDto, SOURCE_ID } from './fixtures/income.js';
import { acc } from './fixtures/income-mount.js';

const OWNER = '99999999-9999-4999-8999-999999999999';
const A = '11111111-1111-4111-8111-111111111111';
const B = '33333333-3333-4333-8333-333333333333';
const TRANSFER_ID = '55555555-5555-4555-8555-555555555555';
const NEWEST = '44444444-4444-4444-8444-444444444444';
const OLDER = '66666666-6666-4666-8666-666666666666';
const KEY = '0f8d3c1e-5b7a-4c2d-9e6f-1a2b3c4d5e6f';

const SEPTEMBER = inflowsKey({ from: '2026-09-01', to: '2026-09-30' });
const OCTOBER = inflowsKey({ from: '2026-10-01', to: '2026-10-31' });
const ALL_TRANSFERS = [...TRANSFERS_KEY, 'all'];
const A_TRANSFERS = [...TRANSFERS_KEY, A];

const credited: InflowDto = { ...inflowDto, accountId: A, creditedAmount: '500' };
const transfer: TransferDto = {
  id: TRANSFER_ID,
  fromAccountId: A,
  toAccountId: B,
  amountSent: '7',
  amountReceived: '7',
  occurredAt: '2026-09-11T00:00:00.000Z',
  note: null,
  realisedRate: null,
  fee: '0',
};
const entry = (id: string, amount: string, recordedAt: string): BalanceEntryDto => ({
  id,
  accountId: A,
  amount,
  recordedAt,
  origin: 'manual',
  transferId: null,
  inflowId: null,
  note: null,
});
const journal = [
  entry(NEWEST, '120', '2026-09-11T00:00:00.000Z'),
  entry(OLDER, '100', '2026-09-01T00:00:00.000Z'),
];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const refusal = () => json({ code: 'entry_not_latest', message: 'No' }, 409);

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((res) => (resolve = res));
  return { promise, resolve };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

const clients: QueryClient[] = [];
afterEach(() => {
  for (const client of clients.splice(0)) client.unmount();
});

/**
 * A client whose one write is held until the test answers it, so the cache can
 * be read while the write is on its way — exactly what a parked write shows.
 */
function setUp(register: (qc: QueryClient, api: ApiClient, signedIn: () => string) => void) {
  const qc = new QueryClient({ defaultOptions: defaultQueryOptions });
  qc.mount();
  clients.push(qc);
  const answer = deferred<Response>();
  register(
    qc,
    {
      fetch: (_path, init) => (init?.method === 'GET' ? Promise.resolve(json([])) : answer.promise),
    },
    () => OWNER,
  );
  const run = (key: MutationKey, vars: unknown) =>
    qc
      .getMutationCache()
      .build(qc, { ...qc.getMutationDefaults(key), mutationKey: key })
      .execute(vars)
      .catch(() => undefined);
  return { qc, answer, run };
}
const accounts = (qc: QueryClient) =>
  Object.fromEntries(
    (qc.getQueryData<AccountDto[]>(ACCOUNTS_KEY) ?? []).map((a) => [a.id, a.balance]),
  );
const ids = (list: { id: string }[] | undefined) => (list ?? []).map((r) => r.id);

/** The day the owner last wrote the balance down, which the «+» lists the accounts by. */
describe('the day a balance was written down', () => {
  const NOTED = '2026-09-01T00:00:00.000Z';
  const MOVED = '2026-09-11T00:00:00.000Z';
  const day = (qc: QueryClient) => {
    const a = qc.getQueryData<AccountDto[]>(ACCOUNTS_KEY)?.[0];
    return [a?.balanceRecordedAt, a?.balanceDeclaredAt];
  };
  const start = (over: object) => {
    const at = setUp(registerAccountMutations);
    at.qc.setQueryData(ACCOUNTS_KEY, [
      acc(A, 'USD', { balanceRecordedAt: MOVED, balanceDeclaredAt: NOTED, ...over }),
    ]);
    return at;
  };

  it('is the day of a new balance at once', async () => {
    const { qc, run } = start({});
    const recordedAt = '2026-09-12T00:00:00.000Z';
    void run(RECORD_BALANCE_KEY, {
      ownerId: OWNER,
      id: A,
      input: { amount: '5', recordedAt },
      idempotencyKey: KEY,
    });
    await tick();
    expect(day(qc)).toEqual([recordedAt, recordedAt]);
  });

  it('goes along with a corrected date', async () => {
    const { qc, run } = start({ balanceDeclaredAt: MOVED });
    qc.setQueryData(balancesKey(A), journal);
    const recordedAt = '2026-09-10T00:00:00.000Z';
    void run(EDIT_BALANCE_KEY, {
      ownerId: OWNER,
      accountId: A,
      entryId: NEWEST,
      input: { recordedAt },
    });
    await tick();
    expect(day(qc)).toEqual([recordedAt, recordedAt]);
  });

  it.each([
    { by: 'a transfer', over: { origin: 'transfer', transferId: TRANSFER_ID } as const },
    { by: 'a Spend', over: { bySpend: true, spendId: TRANSFER_ID } as const },
  ])('falls back past the entry of $by to the balance written before it', async ({ over }) => {
    const { qc, run } = start({ balanceDeclaredAt: MOVED });
    const between = '2026-09-05T00:00:00.000Z';
    qc.setQueryData(balancesKey(A), [
      journal[0]!,
      { ...entry(TRANSFER_ID, '110', between), ...over },
      journal[1]!,
    ]);
    void run(DELETE_BALANCE_KEY, { ownerId: OWNER, accountId: A, entryId: NEWEST });
    await tick();
    expect(day(qc)).toEqual([between, NOTED]);
  });
});

describe('a receipt recorded offline', () => {
  it('shows under the pending id of its create, so an edit queued behind it can name it', async () => {
    const { qc, run } = setUp(registerIncomeMutations);
    qc.setQueryData(SEPTEMBER, []);

    void run(CREATE_INFLOW_KEY, {
      ownerId: OWNER,
      input: { incomeSourceId: SOURCE_ID, amount: '500', receivedOn: '2026-09-10' },
      idempotencyKey: KEY,
    });
    await tick();

    expect(ids(qc.getQueryData<InflowDto[]>(SEPTEMBER))).toEqual([pendingId(KEY)]);
  });
});

describe('a corrected receipt', () => {
  it('shows the new amount on its row and moves the credited balance by the difference, then takes both back when the server refuses', async () => {
    const { qc, answer, run } = setUp(registerIncomeMutations);
    qc.setQueryData(ACCOUNTS_KEY, [acc(A, 'USD', { balance: '1500' })]);
    qc.setQueryData(SEPTEMBER, [credited]);

    const done = run(UPDATE_INFLOW_KEY, {
      ownerId: OWNER,
      id: INFLOW_ID,
      input: { amount: '450', accountId: A },
      accountIds: [A],
    });
    await tick();
    expect(qc.getQueryData<InflowDto[]>(SEPTEMBER)?.[0]).toMatchObject({
      amount: '450',
      creditedAmount: '450',
    });
    expect(accounts(qc)).toEqual({ [A]: '1450' });

    answer.resolve(refusal());
    await done;
    expect(qc.getQueryData<InflowDto[]>(SEPTEMBER)).toEqual([credited]);
    expect(accounts(qc)).toEqual({ [A]: '1500' });
  });

  it('moves to the month and the account it now belongs to', async () => {
    const { qc, run } = setUp(registerIncomeMutations);
    qc.setQueryData(ACCOUNTS_KEY, [
      acc(A, 'USD', { balance: '1500' }),
      acc(B, 'USD', { balance: '200' }),
    ]);
    qc.setQueryData(SEPTEMBER, [credited]);
    qc.setQueryData(OCTOBER, []);

    void run(UPDATE_INFLOW_KEY, {
      ownerId: OWNER,
      id: INFLOW_ID,
      input: { receivedOn: '2026-10-02', accountId: B },
      accountIds: [A, B],
    });
    await tick();

    expect(ids(qc.getQueryData<InflowDto[]>(SEPTEMBER))).toEqual([]);
    expect(qc.getQueryData<InflowDto[]>(OCTOBER)).toEqual([
      { ...credited, receivedOn: '2026-10-02', accountId: B, creditedAmount: '500' },
    ]);
    expect(accounts(qc)).toEqual({ [A]: '1000', [B]: '700' });
  });

  it('takes its credit off the account when the credit is removed', async () => {
    const { qc, run } = setUp(registerIncomeMutations);
    qc.setQueryData(ACCOUNTS_KEY, [acc(A, 'USD', { balance: '1500' })]);
    qc.setQueryData(SEPTEMBER, [credited]);

    void run(UPDATE_INFLOW_KEY, {
      ownerId: OWNER,
      id: INFLOW_ID,
      input: { accountId: null },
      accountIds: [A],
    });
    await tick();

    expect(qc.getQueryData<InflowDto[]>(SEPTEMBER)?.[0]).toMatchObject({
      accountId: null,
      creditedAmount: null,
    });
    expect(accounts(qc)).toEqual({ [A]: '1000' });
  });
});

describe('a deleted receipt', () => {
  it('leaves its list and its account at once, and comes back when the server refuses', async () => {
    const { qc, answer, run } = setUp(registerIncomeMutations);
    qc.setQueryData(ACCOUNTS_KEY, [acc(A, 'USD', { balance: '1500' })]);
    qc.setQueryData(SEPTEMBER, [credited]);

    const done = run(DELETE_INFLOW_KEY, { ownerId: OWNER, id: INFLOW_ID, accountIds: [A] });
    await tick();
    expect(ids(qc.getQueryData<InflowDto[]>(SEPTEMBER))).toEqual([]);
    expect(accounts(qc)).toEqual({ [A]: '1000' });

    answer.resolve(refusal());
    await done;
    expect(qc.getQueryData<InflowDto[]>(SEPTEMBER)).toEqual([credited]);
    expect(accounts(qc)).toEqual({ [A]: '1500' });
  });

  it('is left to a refetch, not to the snapshot, when its create never reached the server', async () => {
    const { qc, run } = setUp(registerIncomeMutations);
    const parked = { ...inflowDto, id: pendingId(KEY) };
    qc.setQueryData(SEPTEMBER, [parked]);

    await run(DELETE_INFLOW_KEY, { ownerId: OWNER, id: pendingId(KEY), accountIds: [] });

    // The snapshot still holds the row its refused create had put there; restoring it would resurrect it.
    expect(ids(qc.getQueryData<InflowDto[]>(SEPTEMBER))).toEqual([]);
    expect(qc.getQueryState(SEPTEMBER)?.isInvalidated).toBe(true);
  });
});

describe('a corrected transfer', () => {
  it('shows the new amounts in every list and moves both balances, then takes it all back when the server refuses', async () => {
    const { qc, answer, run } = setUp(registerTransferMutations);
    qc.setQueryData(ACCOUNTS_KEY, [
      acc(A, 'USD', { balance: '93' }),
      acc(B, 'USD', { balance: '207' }),
    ]);
    qc.setQueryData(ALL_TRANSFERS, [transfer]);
    qc.setQueryData(A_TRANSFERS, [transfer]);

    const done = run(UPDATE_TRANSFER_KEY, {
      ownerId: OWNER,
      id: TRANSFER_ID,
      input: { amountSent: '10' },
    });
    await tick();
    for (const key of [ALL_TRANSFERS, A_TRANSFERS])
      expect(qc.getQueryData<TransferDto[]>(key)?.[0]).toMatchObject({
        amountSent: '10',
        // Same currency: the fee stays, so what arrived moves with what was sent.
        amountReceived: '10',
        fee: '0',
      });
    expect(accounts(qc)).toEqual({ [A]: '90', [B]: '210' });

    answer.resolve(refusal());
    await done;
    expect(qc.getQueryData(ALL_TRANSFERS)).toEqual([transfer]);
    expect(accounts(qc)).toEqual({ [A]: '93', [B]: '207' });
  });

  it('moves each side by its own amount when the currencies differ', async () => {
    const { qc, run } = setUp(registerTransferMutations);
    const exchange = { ...transfer, amountReceived: '630', realisedRate: '90', fee: null };
    qc.setQueryData(ACCOUNTS_KEY, [
      acc(A, 'USD', { balance: '93' }),
      acc(B, 'RUB', { balance: '630' }),
    ]);
    qc.setQueryData(ALL_TRANSFERS, [exchange]);

    void run(UPDATE_TRANSFER_KEY, {
      ownerId: OWNER,
      id: TRANSFER_ID,
      input: { amountSent: '10', amountReceived: '900' },
    });
    await tick();

    expect(accounts(qc)).toEqual({ [A]: '90', [B]: '900' });
  });
});

describe('a deleted transfer', () => {
  it('leaves every list and gives both balances back, and returns when the server refuses', async () => {
    const { qc, answer, run } = setUp(registerTransferMutations);
    qc.setQueryData(ACCOUNTS_KEY, [
      acc(A, 'USD', { balance: '93' }),
      acc(B, 'USD', { balance: '207' }),
    ]);
    qc.setQueryData(ALL_TRANSFERS, [transfer]);

    const done = run(DELETE_TRANSFER_KEY, { ownerId: OWNER, id: TRANSFER_ID });
    await tick();
    expect(ids(qc.getQueryData<TransferDto[]>(ALL_TRANSFERS))).toEqual([]);
    expect(accounts(qc)).toEqual({ [A]: '100', [B]: '200' });

    answer.resolve(refusal());
    await done;
    expect(qc.getQueryData(ALL_TRANSFERS)).toEqual([transfer]);
    expect(accounts(qc)).toEqual({ [A]: '93', [B]: '207' });
  });
});

describe('a corrected balance', () => {
  it('shows in the journal and on the account, and is taken back when the server refuses', async () => {
    const { qc, answer, run } = setUp(registerAccountMutations);
    qc.setQueryData(ACCOUNTS_KEY, [
      acc(A, 'USD', { balance: '120', balanceRecordedAt: journal[0]?.recordedAt }),
    ]);
    qc.setQueryData(balancesKey(A), journal);

    const done = run(EDIT_BALANCE_KEY, {
      ownerId: OWNER,
      accountId: A,
      entryId: NEWEST,
      input: { amount: '130' },
    });
    await tick();
    expect(qc.getQueryData<BalanceEntryDto[]>(balancesKey(A))?.map((e) => e.amount)).toEqual([
      '130',
      '100',
    ]);
    expect(accounts(qc)).toEqual({ [A]: '130' });

    answer.resolve(refusal());
    await done;
    expect(qc.getQueryData(balancesKey(A))).toEqual(journal);
    expect(accounts(qc)).toEqual({ [A]: '120' });
  });
});

describe('a deleted balance', () => {
  it('hands the account back to the entry before it, and returns when the server refuses', async () => {
    const { qc, answer, run } = setUp(registerAccountMutations);
    qc.setQueryData(ACCOUNTS_KEY, [
      acc(A, 'USD', { balance: '120', balanceRecordedAt: journal[0]?.recordedAt }),
    ]);
    qc.setQueryData(balancesKey(A), journal);

    const done = run(DELETE_BALANCE_KEY, { ownerId: OWNER, accountId: A, entryId: NEWEST });
    await tick();
    expect(ids(qc.getQueryData<BalanceEntryDto[]>(balancesKey(A)))).toEqual([OLDER]);
    expect(qc.getQueryData<AccountDto[]>(ACCOUNTS_KEY)?.[0]).toMatchObject({
      balance: '100',
      balanceRecordedAt: journal[1]?.recordedAt,
    });

    answer.resolve(refusal());
    await done;
    expect(qc.getQueryData(balancesKey(A))).toEqual(journal);
    expect(accounts(qc)).toEqual({ [A]: '120' });
  });

  it('leaves the account with no balance when it was the only entry', async () => {
    const { qc, run } = setUp(registerAccountMutations);
    qc.setQueryData(ACCOUNTS_KEY, [
      acc(A, 'USD', { balance: '120', balanceRecordedAt: journal[0]?.recordedAt }),
    ]);
    qc.setQueryData(balancesKey(A), [journal[0]]);

    void run(DELETE_BALANCE_KEY, { ownerId: OWNER, accountId: A, entryId: NEWEST });
    await tick();

    expect(qc.getQueryData<AccountDto[]>(ACCOUNTS_KEY)?.[0]).toMatchObject({
      balance: null,
      balanceRecordedAt: null,
    });
  });
});
