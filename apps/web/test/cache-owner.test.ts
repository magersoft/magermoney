import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, hydrate, type MutationKey } from '@tanstack/vue-query';
import { registerOfflineWrites } from '../src/app/offline-writes.js';
import { defaultQueryOptions, replayOfflineMutations } from '../src/app/query.js';
import { CACHE_OWNER_KEY, claimCache } from '../src/shared/api/cache-owner.js';
import type { ApiClient } from '../src/shared/api/client.js';
import { PENDING_IDS_KEY, pendingId, rememberSentId } from '../src/shared/api/pending-ids.js';
import { UNSAVED_KEY, unsavedWrites, type UnsavedWrite } from '../src/shared/api/unsaved-writes.js';
import { ACCOUNTS_KEY, RECORD_BALANCE_KEY } from '../src/modules/accounts/offline.js';

/**
 * The cache on a device is one person's at a time. A session that lapsed
 * leaves the previous person's answers, parked writes and unsaved list behind
 * on purpose (ADR 0011) — for that person. Whoever signs in next either is
 * them, and finds it all, or is someone else, and finds none of it.
 */

const A = '99999999-9999-4999-8999-999999999999';
const B = '88888888-8888-4888-8888-888888888888';
const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111';
const KEY = '0f8d3c1e-5b7a-4c2d-9e6f-1a2b3c4d5e6f';
const CREATE_KEY = '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

const balanceOf = (ownerId: string) => ({
  ownerId,
  id: ACCOUNT_ID,
  input: { amount: '120' },
  idempotencyKey: KEY,
});
const unsavedOf = (ownerId: string): UnsavedWrite => ({
  id: `unsaved-${ownerId}`,
  mutationKey: [...RECORD_BALANCE_KEY],
  variables: balanceOf(ownerId),
  status: 404,
  code: 'NOT_FOUND',
  madeAt: 1,
  refusedAt: 2,
});

/** A write parked offline shortly before the session lapsed, as it comes back from IndexedDB. */
const parked = (mutationKey: MutationKey, variables: unknown) => ({
  mutationKey,
  state: {
    context: undefined,
    data: undefined,
    error: null,
    failureCount: 1,
    failureReason: null,
    isPaused: true,
    status: 'pending' as const,
    variables,
    submittedAt: Date.now(),
  },
});

const clients: QueryClient[] = [];
const api = (): ApiClient => ({
  fetch: vi.fn(async () => new Response(null, { status: 500 })),
});

/**
 * What `owner`'s session left on the device: their accounts on screen, a
 * balance parked behind a receipt whose create already went out, and a write
 * the server refused. `stamped` says whether the cache knew whose it was (a
 * cache written before this release did not).
 */
function leftBy(owner: string, client: ApiClient, signedIn: () => string | null, stamped = true) {
  const qc = new QueryClient({ defaultOptions: defaultQueryOptions });
  qc.mount();
  clients.push(qc);
  registerOfflineWrites(qc, client, signedIn);
  hydrate(qc, { queries: [], mutations: [parked(RECORD_BALANCE_KEY, balanceOf(owner))] });
  qc.setQueryData(ACCOUNTS_KEY, [{ id: ACCOUNT_ID, name: 'Alfa', balance: '100' }]);
  rememberSentId(qc, pendingId(CREATE_KEY), ACCOUNT_ID);
  qc.setQueryData(UNSAVED_KEY, [unsavedOf(owner)]);
  if (stamped) qc.setQueryData(CACHE_OWNER_KEY, owner);
  return qc;
}

afterEach(() => {
  for (const client of clients.splice(0)) client.unmount();
});

describe('signing in on a device a lapsed session left its cache on', () => {
  it('as the same person, finds everything as it was and sends the parked write', async () => {
    const client = api();
    const qc = leftBy(A, client, () => A);

    expect(claimCache(qc, A)).toBe(false);
    void replayOfflineMutations(qc);

    expect(qc.getQueryData(ACCOUNTS_KEY)).toHaveLength(1);
    expect(qc.getQueryData(PENDING_IDS_KEY)).toEqual({ [pendingId(CREATE_KEY)]: ACCOUNT_ID });
    expect(unsavedWrites(qc)).toEqual([unsavedOf(A)]);
    expect(qc.getQueryData(CACHE_OWNER_KEY)).toBe(A);
    await vi.waitFor(() => expect(client.fetch).toHaveBeenCalled());
  });

  it('as someone else, finds nothing of the previous person and sends none of it', async () => {
    const client = api();
    const qc = leftBy(A, client, () => B);

    expect(claimCache(qc, B)).toBe(true);
    void replayOfflineMutations(qc);

    expect(qc.getQueryData(ACCOUNTS_KEY)).toBeUndefined();
    expect(qc.getQueryCache().findAll({ predicate: (q) => q.queryKey[0] !== 'offline' })).toEqual(
      [],
    );
    expect(qc.getMutationCache().getAll()).toEqual([]);
    expect(unsavedWrites(qc)).toEqual([]);
    expect(qc.getQueryData(PENDING_IDS_KEY)).toBeUndefined();
    expect(qc.getQueryData(CACHE_OWNER_KEY)).toBe(B);
    await new Promise((r) => setTimeout(r, 20));
    expect(client.fetch).not.toHaveBeenCalled();
  });

  it('keeps what is plainly the person’s own when the cache does not say whose it is', () => {
    // Written by the release before this one, which kept no owner.
    const qc = leftBy(A, api(), () => A, false);
    qc.setQueryData(UNSAVED_KEY, [unsavedOf(A), unsavedOf(B)]);
    hydrate(qc, { queries: [], mutations: [parked(RECORD_BALANCE_KEY, balanceOf(B))] });

    // Changed hands as far as anything outside the cache can tell.
    expect(claimCache(qc, A)).toBe(true);

    // The answers might be anyone's, and can be fetched again.
    expect(qc.getQueryData(ACCOUNTS_KEY)).toBeUndefined();
    // The writes say whose they are.
    expect(
      qc
        .getMutationCache()
        .getAll()
        .map((m) => m.state.variables),
    ).toEqual([balanceOf(A)]);
    expect(unsavedWrites(qc)).toEqual([unsavedOf(A)]);
    // An edit behind a create of A's still needs to find its row.
    expect(qc.getQueryData(PENDING_IDS_KEY)).toEqual({ [pendingId(CREATE_KEY)]: ACCOUNT_ID });
    expect(qc.getQueryData(CACHE_OWNER_KEY)).toBe(A);
  });
});
