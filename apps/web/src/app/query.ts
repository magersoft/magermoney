import { QueryClient, type DefaultOptions } from '@tanstack/vue-query';
import {
  persistQueryClient,
  type PersistQueryClientOptions,
} from '@tanstack/query-persist-client-core';
import { del, get, update } from 'idb-keyval';
import { ACCOUNTS_KEY } from '@/modules/accounts/offline';
import { INFLOWS_KEY } from '@/modules/income/offline';
import { TRANSFERS_KEY } from '@/modules/transfers/offline';
import { acrossReleases } from '@/shared/api/across-releases';
import { sharedWithOtherTabs } from '@/shared/api/other-tabs';
import { refuseUnknownWrite, retryWhileOnline } from '@/shared/api/offline-write';
import { OFFLINE_KEY } from '@/shared/api/pending-ids';
import { flushWhenLeaving, savePromptly, type PromptPersister } from '@/shared/api/prompt-saves';
import { SessionMutationCache } from '@/shared/api/session-hold';
import { setAsideExpiredWrites } from '@/shared/api/unsaved-writes';
import { onClearClientCaches } from '@/shared/cache/client-caches';

const WEEK_MS = 7 * 24 * 3_600_000;

/**
 * How long a cached answer may be restored after the cache was last saved. The
 * writes parked offline are not held to it (`acrossReleases`).
 */
export const PERSIST_MAX_AGE = WEEK_MS;
/** Cached answers are saved at most this often; what cannot be fetched again goes at once (`savePromptly`). */
const SAVE_INTERVAL = 1000;

/**
 * `offlineFirst` is the point of the PWA: a cached answer is served without a
 * network round trip, and a mutation made on a plane is not thrown away.
 *
 * A mutation is retried only when the request never reached the API, and only
 * while there is a connection. With none, a write fails at once: the form that
 * made it is still open, says nothing was saved and keeps what was typed. Only
 * the writes registered for the offline queue wait instead (`PARKED_OFFLINE`),
 * for the connection and, after a 401, for a session (ADR 0011): theirs is the
 * code a restored mutation can find. Any other paused write would be stored,
 * restored after a restart with nothing to send it, and lost without a word
 * (ADR 0012). An answer the server gave about the write itself — 400, 409,
 * 500 — is final and is never sent twice: a second `recordBalance` would be a
 * second entry in the journal. While nobody is signed in,
 * `SessionMutationCache` holds the queue's writes that start, and no others
 * (ADR 0015).
 *
 * A write restored from IndexedDB takes its code from the defaults registered
 * under its key. One parked by an earlier release under a key this release no
 * longer registers has none, and is refused rather than guessed at
 * (`refuseUnknownWrite`); `parked-writes.json` is what keeps that from shipping.
 */
export const defaultQueryOptions: DefaultOptions = {
  queries: { staleTime: 60_000, gcTime: WEEK_MS, networkMode: 'offlineFirst', retry: 1 },
  mutations: {
    networkMode: 'always',
    retry: retryWhileOnline,
    mutationFn: refuseUnknownWrite,
  },
};

/** Its writes wait for a session as they wait for a connection, once `bindCacheToSession` says where the session is. */
export const queryClient = new QueryClient({
  defaultOptions: defaultQueryOptions,
  mutationCache: new SessionMutationCache(),
});
/**
 * What the offline queue keeps for itself cannot be fetched again, and nothing
 * subscribes to most of it: TanStack would collect it from a tab left open past
 * `gcTime`, and the next save would take it off the device. Only sign-out and
 * `claimCache` remove it (ADR 0011). Registered before the restore, which takes
 * its `gcTime` from here.
 */
queryClient.setQueryDefaults(OFFLINE_KEY, { gcTime: Number.POSITIVE_INFINITY });

/**
 * The cache outlives the tab: IndexedDB, not memory, and not localStorage. It
 * outlives the release and a long absence too, but only in part: an update, or
 * a week without a save, drops the cached answers and keeps the writes still
 * parked offline (`acrossReleases`). A parked write and the queue's own
 * bookkeeping are written the moment they change, and whatever is still
 * waiting when the page is hidden (`savePromptly`, `flushWhenLeaving`).
 *
 * One per tab. The tabs open on the device share one copy, and each save keeps
 * what only the others had parked in it (`sharedWithOtherTabs`).
 */
export function createPersister(): PromptPersister {
  return savePromptly(
    acrossReleases(
      sharedWithOtherTabs({
        get: (key) => get<string>(key),
        update: (key, updater) => update<string>(key, updater),
        del: (key) => del(key),
      }),
      { release: __APP_VERSION__, maxAge: PERSIST_MAX_AGE },
    ),
    SAVE_INTERVAL,
  );
}

/** This tab's. */
export const persister = createPersister();
flushWhenLeaving(persister);

/**
 * The buster is the app version: a release whose queries changed shape must not
 * hydrate from the previous release's cache. The persister has already let the
 * parked writes through by then, and dropped the answers of a cache too old to
 * trust; TanStack's own age limit would drop the writes with them, so it is off.
 */
export function persistOptions(
  client: QueryClient,
  tab: PromptPersister = persister,
): PersistQueryClientOptions {
  return {
    queryClient: client,
    persister: tab,
    maxAge: Number.POSITIVE_INFINITY,
    buster: __APP_VERSION__,
  };
}

let cacheRestoredResolve!: () => void;
/**
 * Settles once the persisted cache has been read back, paused mutations
 * included (`dehydrate` keeps exactly those). `VueQueryPlugin` owns the restore,
 * so this is how the rest of the app learns that it has happened.
 */
export const cacheRestored = new Promise<void>((resolve) => {
  cacheRestoredResolve = resolve;
});

/**
 * Handed to `VueQueryPlugin`, which gates mounting on the restore. Persisting at
 * module scope instead would race hydration against the first fetches.
 */
export function clientPersister(client: QueryClient): [() => void, Promise<void>] {
  const [unsubscribe, restored] = persistQueryClient(persistOptions(client));
  void restored.then(cacheRestoredResolve, cacheRestoredResolve);
  return [unsubscribe, restored];
}

/**
 * Sends the writes that were made offline. A mutation restored from IndexedDB
 * is paused until something resumes it. `bindCacheToSession` calls this once
 * the cache is back and claimed for someone signed in; resumed with nobody
 * signed in, a write would only pause again. A create parked for longer than
 * the server remembers its key is not sent but kept for the person to decide
 * on (`setAsideExpiredWrites`).
 */
export async function replayOfflineMutations(client: QueryClient): Promise<void> {
  setAsideExpiredWrites(client);
  await client.resumePausedMutations();
  await Promise.all([
    client.invalidateQueries({ queryKey: ACCOUNTS_KEY }),
    client.invalidateQueries({ queryKey: TRANSFERS_KEY }),
    client.invalidateQueries({ queryKey: INFLOWS_KEY }),
  ]);
}

/**
 * Both halves of the cache go at sign-out: the in-memory one, and the copy in
 * IndexedDB that would otherwise hydrate the next account from the previous
 * one. Registered here rather than in `main.ts` so that owning the cache and
 * clearing it cannot drift apart.
 *
 * Mutations still waiting for a connection go with them (`clear` empties the
 * mutation cache too, and `sign-out-clears-caches` holds it to that): they were
 * made by the account that is leaving, and replaying them under the next
 * person's token would write their money into someone else's journal. Only the
 * person signing out runs this: a session that lapsed leaves them for their
 * owner, and `claimCache` removes them if someone else signs in (ADR 0011).
 */
onClearClientCaches(async () => {
  queryClient.clear();
  await persister.removeClient();
});
