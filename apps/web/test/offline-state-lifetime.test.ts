import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dehydrate, hydrate, QueryClient, type QueryKey } from '@tanstack/vue-query';
import { defaultQueryOptions, queryClient } from '../src/app/query.js';
import { ACCOUNTS_KEY, RECORD_BALANCE_KEY } from '../src/modules/accounts/offline.js';
import { CACHE_OWNER_KEY, claimCache } from '../src/shared/api/cache-owner.js';
import { PENDING_IDS_KEY, pendingId } from '../src/shared/api/pending-ids.js';
import { UNSAVED_KEY, type UnsavedWrite } from '../src/shared/api/unsaved-writes.js';

/**
 * What the offline queue keeps for itself under `['offline']` is fetched from
 * nowhere: nothing subscribes to the pending ids or the owner, and the unsaved
 * list only while its notice is on screen. TanStack collects a query nobody
 * subscribes to once its `gcTime` runs out, and the next save then takes it out
 * of IndexedDB too. A tab left open that long would lose the row an edit queued
 * behind a create resolves its id with, and the owner that tells a returning
 * person from someone else (ADR 0011).
 *
 * The tab is the app's own client, `queryClient`: the defaults that keep these
 * entries are registered on it, not on a client a test builds for itself.
 */

const A = '99999999-9999-4999-8999-999999999999';
const B = '88888888-8888-4888-8888-888888888888';
const CREATE_KEY = '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const SENT_ID = '11111111-1111-4111-8111-111111111111';

/** Longer than any cached answer is kept without a subscriber. */
const OPEN_LONGER_THAN_GC = (defaultQueryOptions.queries?.gcTime as number) + 1;

const unsavedOf = (ownerId: string): UnsavedWrite => ({
  id: `unsaved-${ownerId}`,
  mutationKey: [...RECORD_BALANCE_KEY],
  variables: { ownerId, id: SENT_ID, input: { amount: '120' }, idempotencyKey: CREATE_KEY },
  status: 404,
  code: 'NOT_FOUND',
  madeAt: 1,
  refusedAt: 2,
});

const kept: ReadonlyArray<readonly [string, QueryKey, unknown]> = [
  ['the pending ids', PENDING_IDS_KEY, { [pendingId(CREATE_KEY)]: SENT_ID }],
  ['the owner', CACHE_OWNER_KEY, A],
  ['the unsaved list', UNSAVED_KEY, [unsavedOf(A)]],
];

/** A cached answer: fetched again when needed, so collecting it is right. */
const ANSWER_KEY = [...ACCOUNTS_KEY, 'list'];

beforeEach(() => {
  // Installed before any query exists: a query schedules its collection when it is made.
  vi.useFakeTimers();
});

afterEach(() => {
  queryClient.clear();
  vi.useRealTimers();
});

describe('a tab open longer than gcTime', () => {
  it.each(kept)('keeps %s written in this tab', (_, queryKey, data) => {
    queryClient.setQueryData(queryKey, data);
    queryClient.setQueryData(ANSWER_KEY, []);

    vi.advanceTimersByTime(OPEN_LONGER_THAN_GC);

    // The collector did run: the answer nobody subscribed to is gone.
    expect(queryClient.getQueryData(ANSWER_KEY)).toBeUndefined();
    expect(queryClient.getQueryData(queryKey)).toEqual(data);
  });

  it.each(kept)('keeps %s restored from the device', async (_, queryKey, data) => {
    // As the persister restores it: dehydrated, then hydrated into the app's client.
    const saved = new QueryClient();
    saved.setQueryData(queryKey, data);
    saved.setQueryData(ANSWER_KEY, []);
    const state = dehydrate(saved);
    saved.clear();

    hydrate(queryClient, state);
    vi.advanceTimersByTime(OPEN_LONGER_THAN_GC);

    expect(queryClient.getQueryData(ANSWER_KEY)).toBeUndefined();
    expect(queryClient.getQueryData(queryKey)).toEqual(data);
  });
});

describe('after a tab open longer than gcTime, ADR 0011 still decides', () => {
  beforeEach(() => {
    for (const [, queryKey, data] of kept) queryClient.setQueryData(queryKey, data);
    vi.advanceTimersByTime(OPEN_LONGER_THAN_GC);
  });

  it('someone else signing in takes the previous person’s pending ids and unsaved entries', () => {
    queryClient.setQueryData<UnsavedWrite[]>(UNSAVED_KEY, (list = []) => [...list, unsavedOf(B)]);

    expect(claimCache(queryClient, B)).toBe(true);

    expect(queryClient.getQueryData(PENDING_IDS_KEY)).toBeUndefined();
    expect(queryClient.getQueryData(UNSAVED_KEY)).toEqual([unsavedOf(B)]);
    expect(queryClient.getQueryData(CACHE_OWNER_KEY)).toBe(B);
  });

  it('the same person signing in again finds them all', () => {
    expect(claimCache(queryClient, A)).toBe(false);

    for (const [, queryKey, data] of kept) expect(queryClient.getQueryData(queryKey)).toEqual(data);
  });

  it('signing out takes everything under the offline key', () => {
    queryClient.clear();

    for (const [, queryKey] of kept) expect(queryClient.getQueryData(queryKey)).toBeUndefined();
  });
});
