import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  QueryClient,
  dehydrate,
  hydrate,
  onlineManager,
  type DehydratedState,
  type MutationKey,
} from '@tanstack/vue-query';
import { IDEMPOTENCY_TTL_DAYS } from '@magermoney/contracts';
import { registerOfflineWrites } from '../src/app/offline-writes.js';
import { defaultQueryOptions, replayOfflineMutations } from '../src/app/query.js';
import type { ApiClient } from '../src/shared/api/client.js';
import { KEY_LIFETIME } from '../src/shared/api/idempotency.js';
import { unsavedWrites } from '../src/shared/api/unsaved-writes.js';
import { EDIT_BALANCE_KEY, RECORD_BALANCE_KEY } from '../src/modules/accounts/offline.js';

const DAY = 24 * 3_600_000;
const OWNER = '99999999-9999-4999-8999-999999999999';
const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111';
const ENTRY_ID = '44444444-4444-4444-8444-444444444444';
const KEY = '0f8d3c1e-5b7a-4c2d-9e6f-1a2b3c4d5e6f';

const balanceVars = {
  ownerId: OWNER,
  id: ACCOUNT_ID,
  input: { amount: '120', recordedAt: '2026-11-01T09:30:00.000Z' },
  idempotencyKey: KEY,
};
const editVars = {
  ownerId: OWNER,
  accountId: ACCOUNT_ID,
  entryId: ENTRY_ID,
  input: { amount: '130' },
};
const entryDto = {
  id: ENTRY_ID,
  accountId: ACCOUNT_ID,
  amount: '120',
  recordedAt: '2026-11-01T09:30:00.000Z',
  origin: 'manual',
  transferId: null,
  inflowId: null,
  note: null,
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** The network as the device has it, and a server that takes every write. */
const server = (): ApiClient & { sent: string[] } => {
  const sent: string[] = [];
  return {
    sent,
    fetch: vi.fn(async (path: string, init?: RequestInit) => {
      if (!onlineManager.isOnline()) throw new TypeError('Failed to fetch');
      const method = init?.method ?? 'GET';
      if (method !== 'GET') sent.push(`${method} ${path}`);
      return method === 'GET' ? json([]) : json(entryDto, method === 'POST' ? 201 : 200);
    }),
  };
};

const clients: QueryClient[] = [];
const appClient = (api: ApiClient) => {
  const qc = new QueryClient({ defaultOptions: defaultQueryOptions });
  qc.mount();
  clients.push(qc);
  registerOfflineWrites(qc, api, () => OWNER);
  return qc;
};
const write = (qc: QueryClient, key: MutationKey, vars: unknown) =>
  qc
    .getMutationCache()
    .build(qc, { mutationKey: key })
    .execute(vars)
    .catch(() => undefined);

async function until(done: () => boolean, what: string): Promise<void> {
  // The retryer sleeps its back-off before it notices there is no network.
  for (let i = 0; i < 400; i++) {
    if (done()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`Never happened: ${what}`);
}
const settled = (qc: QueryClient) =>
  until(
    () =>
      qc
        .getMutationCache()
        .getAll()
        .every((m) => m.state.status === 'success' || m.state.status === 'error'),
    'every write settled',
  );

/**
 * A write parked offline on an earlier start, `age` ago, as IndexedDB gives it
 * back: the moment it was made travels with it.
 */
async function parkedAgo(key: MutationKey, vars: unknown, age: number): Promise<DehydratedState> {
  const previous = appClient(server());
  onlineManager.setOnline(false);
  void write(previous, key, vars);
  await until(() => previous.getMutationCache().getAll()[0]?.state.isPaused === true, 'parked');
  const stored = JSON.parse(JSON.stringify(dehydrate(previous))) as DehydratedState;
  onlineManager.setOnline(true);
  for (const m of stored.mutations) m.state.submittedAt = Date.now() - age;
  return stored;
}

afterEach(() => {
  onlineManager.setOnline(true);
  for (const client of clients.splice(0)) client.unmount();
  vi.restoreAllMocks();
});

describe('a create parked for longer than the server remembers its key', () => {
  it('is not sent: it waits in the unsaved list for the person to decide', async () => {
    const stored = await parkedAgo(RECORD_BALANCE_KEY, balanceVars, 31 * DAY);
    const madeAt = stored.mutations[0]?.state.submittedAt;
    const api = server();
    const qc = appClient(api);
    hydrate(qc, stored);

    await replayOfflineMutations(qc);
    await settled(qc);

    expect(api.sent).toEqual([]);
    expect(qc.getMutationCache().getAll()).toEqual([]);
    expect(unsavedWrites(qc)).toEqual([
      {
        id: expect.any(String),
        mutationKey: RECORD_BALANCE_KEY,
        variables: balanceVars,
        status: null,
        code: 'expired',
        madeAt,
        refusedAt: expect.any(Number),
      },
    ]);
  }, 15000);

  it('is logged by its key and code alone', async () => {
    const logged = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const stored = await parkedAgo(RECORD_BALANCE_KEY, balanceVars, 31 * DAY);
    const qc = appClient(server());
    hydrate(qc, stored);

    await replayOfflineMutations(qc);

    expect(logged).toHaveBeenCalledWith(expect.any(String), RECORD_BALANCE_KEY, 'expired');
    expect(JSON.stringify(logged.mock.calls)).not.toContain(balanceVars.input.amount);
  }, 15000);

  it('goes out as usual while its key is still remembered', async () => {
    const stored = await parkedAgo(RECORD_BALANCE_KEY, balanceVars, 28 * DAY);
    const api = server();
    const qc = appClient(api);
    hydrate(qc, stored);

    await replayOfflineMutations(qc);
    await settled(qc);

    expect(api.sent).toEqual([`POST /accounts/${ACCOUNT_ID}/balances`]);
    expect(unsavedWrites(qc)).toEqual([]);
  }, 15000);
});

describe('a correction parked for longer than that', () => {
  it('goes out as usual: it carries no key, and sending it twice writes the same thing', async () => {
    const stored = await parkedAgo(EDIT_BALANCE_KEY, editVars, 60 * DAY);
    const api = server();
    const qc = appClient(api);
    hydrate(qc, stored);

    await replayOfflineMutations(qc);
    await settled(qc);

    expect(api.sent).toEqual([`PATCH /balances/${ENTRY_ID}`]);
    expect(unsavedWrites(qc)).toEqual([]);
  }, 15000);
});

describe('how long a key is trusted on the device', () => {
  it('is shorter than the server keeps it, so a clock running ahead cannot outlive it', () => {
    expect(KEY_LIFETIME).toBeLessThan(IDEMPOTENCY_TTL_DAYS * DAY);
    expect(KEY_LIFETIME).toBeGreaterThan(28 * DAY);
  });
});
