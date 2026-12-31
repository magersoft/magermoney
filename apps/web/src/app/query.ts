import { onlineManager, QueryClient, type DefaultOptions } from '@tanstack/vue-query';
import {
  persistQueryClient,
  persistQueryClientSave,
  type PersistQueryClientOptions,
} from '@tanstack/query-persist-client-core';
import { get, update, type UseStore } from 'idb-keyval';
import { ACCOUNTS_KEY } from '@/modules/accounts/offline';
import { CURRENCIES_KEY } from '@/modules/currencies/offline';
import { INCOME_SOURCES_KEY, INFLOWS_KEY } from '@/modules/income/offline';
import { PROFILE_KEY } from '@/modules/profile/offline';
import { CREATE_SPEND_KEY } from '@/modules/spends/offline';
import { TRANSFERS_KEY } from '@/modules/transfers/offline';
import { acrossReleases } from '@/shared/api/across-releases';
import { CACHE_OWNER_KEY } from '@/shared/api/cache-owner';
import { ApiError } from '@/shared/api/client';
import { connectionOf, tellWhoAsks } from '@/shared/api/connection';
import { financialStorage } from '@/shared/api/financial-storage';
import {
  sharedWithOtherTabs,
  type SharedCache,
  type DeviceStore,
  type StoredWrite,
} from '@/shared/api/other-tabs';
import { staleBeforeLastWrite } from '@/shared/api/last-write';
import { refuseUnknownWrite, retryWhileOnline } from '@/shared/api/offline-write';
import { OFFLINE_KEY } from '@/shared/api/pending-ids';
import { flushWhenLeaving, savePromptly, type PromptPersister } from '@/shared/api/prompt-saves';
import { NoAnswerError } from '@/shared/api/read-time';
import { mayWait, SessionMutationCache } from '@/shared/api/session-hold';
import { takeTurns, type QueueTurns } from '@/shared/api/queue-turns';
import { thisTabInBrowser, type ThisTab } from '@/shared/api/tabs';
import {
  hasAnswer,
  isWaitedFor,
  saveBeforeRefetch,
  setAsideExpiredWrites,
} from '@/shared/api/unsaved-writes';
import { PERSIST_MAX_AGE } from '@/shared/api/answer-cache';
import { onClearClientCaches } from '@/shared/cache/client-caches';
import { caught } from '@/shared/errors/caught';

export { PERSIST_MAX_AGE };
/** Interval for repeat reads. First answers are batched promptly. */
const SAVE_INTERVAL = 1000;

// A document opened offline gets no initial offline event. Seed the manager
// before restoring the queue. Its normal listeners handle the next change.
if (navigator.onLine === false) onlineManager.setOnline(false);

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
  queries: {
    staleTime: 60_000,
    gcTime: PERSIST_MAX_AGE,
    networkMode: 'offlineFirst',
    // One that was given up has waited a minute: the screen has said so and offers to try again.
    retry: (failures, error) => failures < 1 && !(error instanceof NoAnswerError),
    persister: tellWhoAsks,
  },
  mutations: {
    networkMode: 'always',
    retry: retryWhileOnline,
    mutationFn: refuseUnknownWrite,
  },
};

/** Its writes wait for a session as they wait for a connection, once `bindCacheToSession` says where the session is. */
export const queryClient: QueryClient = new QueryClient({
  defaultOptions: defaultQueryOptions,
  mutationCache: new SessionMutationCache({
    /*
     * The person's list is kept for a day, so a currency taken off it on another
     * device is still offered on this one. The refusal is how this one learns.
     * Refresh the sources before correcting a receipt: another device may
     * have changed its currency or marked its source as separate.
     */
    onError: (error) => {
      if (!(error instanceof ApiError)) return;
      if (error.code === 'CURRENCY_NOT_CONNECTED')
        void queryClient.invalidateQueries({ queryKey: CURRENCIES_KEY });
      else if (error.code !== 'separate_income' && error.code !== 'payday_changed') return;
      void queryClient.invalidateQueries({ queryKey: INCOME_SOURCES_KEY });
    },
  }),
});
/**
 * What the offline queue keeps for itself cannot be fetched again, and nothing
 * subscribes to most of it: TanStack would collect it from a tab left open past
 * `gcTime`, and the next save would take it off the device. Only sign-out and
 * `claimCache` remove it (ADR 0011). Registered before the restore, which takes
 * its `gcTime` from here.
 */
queryClient.setQueryDefaults(OFFLINE_KEY, { gcTime: Number.POSITIVE_INFINITY });
// From before the first request, so that the time of every answer is known.
connectionOf(queryClient);

// Bound startup only. A slow ordinary save (or sign-out) must still finish.
const deviceStore = (connection?: UseStore): DeviceStore => ({
  get: (key) => get<string>(key, connection),
  update: (key, updater) => update<string | undefined>(key, updater, connection),
});

// The families a parked write can change, including lists this sender
// never opened. Only these names, never row ids, go in the change markers.
function queueFamilies(write: StoredWrite): string[] {
  const kind = write.mutationKey?.[0];
  if (kind === CREATE_SPEND_KEY[0]) return [ACCOUNTS_KEY[0]];
  if (kind === TRANSFERS_KEY[0]) return [kind, ACCOUNTS_KEY[0]];
  if (kind === INFLOWS_KEY[0]) {
    const vars = write.state.variables as
      | {
          input?: { accountId?: string; payday?: unknown };
          accountIds?: string[];
          undoPayday?: unknown;
        }
      | undefined;
    return [
      kind,
      ...(vars?.input?.accountId || vars?.accountIds?.length ? [ACCOUNTS_KEY[0]] : []),
      ...(vars?.input?.payday || vars?.undoPayday ? [INCOME_SOURCES_KEY[0]] : []),
    ];
  }
  return kind === ACCOUNTS_KEY[0] || kind === PROFILE_KEY[0] || kind === INCOME_SOURCES_KEY[0]
    ? [kind]
    : [];
}

/**
 * The cache outlives the tab: IndexedDB, not memory, and not localStorage. It
 * outlives the release and a long absence too, but only in part: an update, or
 * a week without a save, drops the cached answers and keeps the writes still
 * parked offline (`acrossReleases`). A parked write and the queue's own
 * bookkeeping are written the moment they change, and whatever is still
 * waiting when the page is hidden (`savePromptly`, `flushWhenLeaving`).
 *
 * One per tab. The tabs open on the device share one copy, and each save keeps
 * what only the others had parked in it (`sharedWithOtherTabs`). With Web
 * Locks (`tab`) each write in it says which tab holds it, and only that tab
 * sends it (ADR 0018).
 */
export function createPersister(tab?: ThisTab): PromptPersister & { shared: SharedCache } {
  const shared = sharedWithOtherTabs(
    deviceStore(),
    tab,
    (watch) => deviceStore((mode, run) => financialStorage(mode, run, watch)),
    queueFamilies,
  );
  return Object.assign(
    savePromptly(
      acrossReleases(shared.persister, { release: __APP_VERSION__, maxAge: PERSIST_MAX_AGE }),
      SAVE_INTERVAL,
    ),
    { shared },
  );
}

/** The turns each client takes, for `replayOfflineMutations` to start once the cache is claimed. */
const turnsOf = new WeakMap<QueryClient, QueueTurns>();

/**
 * The tabs open on the device take turns at sending the queue's writes, so
 * that each goes out once and the writes of a queue go in the order they were
 * made (`takeTurns`, ADR 0018). Without Web Locks there is no tab to take
 * turns as, and each tab sends what it holds, as before (ADR 0016). Returns
 * what stops it.
 */
export function sendInTurns(
  client: QueryClient,
  tabPersister: PromptPersister & { shared: SharedCache },
  tab: ThisTab | undefined,
  signedIn: () => string | null,
): () => void {
  if (!tab) return () => undefined;
  const turns = takeTurns(client, {
    shared: tabPersister.shared,
    tab,
    signedIn,
    save: () => saveNow(client, tabPersister),
  });
  turnsOf.set(client, turns);
  return () => {
    turns.stop();
    turnsOf.delete(client);
  };
}

/** This tab among the others open on the device, where the browser has Web Locks. */
export const thisTab = thisTabInBrowser();
/** This tab's. */
export const persister = createPersister(thisTab);
flushWhenLeaving(persister);

/**
 * The buster is the app version: a release whose queries changed shape must not
 * hydrate from the previous release's cache. The persister has already let the
 * parked writes through by then, and dropped the answers of a cache too old to
 * trust; TanStack's own age limit would drop the writes with them, so it is off.
 */
export function persistOptions(
  client: QueryClient,
  tab: PromptPersister & { shared: SharedCache } = persister,
): PersistQueryClientOptions {
  tab.shared.watchWrites(client);
  const options: PersistQueryClientOptions = {
    queryClient: client,
    // TanStack discards the entire snapshot on invalidation or a restore
    // error, including errors in hydrate itself. Only explicit sign-out
    // gets the device's real removeClient. ADR 0021.
    persister: {
      persistClient: tab.persistClient,
      async restoreClient() {
        try {
          const stored = await tab.restoreClient();
          return stored && staleBeforeLastWrite(stored);
        } catch (error) {
          tab.shared.protectSnapshot(error);
          caught(error, 'Could not restore the device cache');
          console.error('Could not restore the device cache');
          return undefined;
        }
      },
      removeClient: () => undefined,
    },
    maxAge: Number.POSITIVE_INFINITY,
    buster: __APP_VERSION__,
    // Resuming clears isPaused before the server answers. Keep the only copy
    // of an unattended write until it settles, including during retries.
    dehydrateOptions: {
      // A failed refresh still has the last answer. Keep it across restarts
      // just as the open screen does. Never save a failed first read.
      shouldDehydrateQuery: (q) => q.state.data !== undefined,
      shouldDehydrateMutation: (m) =>
        !hasAnswer(m) &&
        (m.state.isPaused || (m.state.status === 'pending' && mayWait(m) && !isWaitedFor(m))),
    },
  };
  saveBeforeRefetch(client, async () => {
    await persistQueryClientSave(options);
    await tab.flush();
  });
  return options;
}

/** Writes the whole cache to the device now, not within the second. */
export async function saveNow(
  client: QueryClient = queryClient,
  tab: PromptPersister & { shared: SharedCache } = persister,
): Promise<void> {
  await persistQueryClientSave(persistOptions(client, tab));
  await tab.flush();
}

export class CacheUnavailable extends Error {
  override name = 'CacheUnavailable';
}

let cacheRestoredResolve!: () => void;
/**
 * Settles once the persisted cache has been read back, paused mutations
 * included. `VueQueryPlugin` owns the restore,
 * so this is how the rest of the app learns that it has happened.
 */
export const cacheRestored = new Promise<void>((resolve) => {
  cacheRestoredResolve = resolve;
}).then(() => {
  // Before the first claim nothing can have saved yet. A protected snapshot
  // must not activate session replay or let forms promise an offline save.
  if (!persister.shared.lastSaveSucceeded())
    throw new CacheUnavailable('Device cache unavailable', persister.shared.restoreFailure());
});

/**
 * Handed to `VueQueryPlugin`, which gates mounting on the restore. Persisting at
 * module scope instead would race hydration against the first fetches.
 */
export function clientPersister(client: QueryClient): [() => void, Promise<void>] {
  const [unsubscribe, restored] = persistQueryClient(persistOptions(client));
  const ready = restored
    .catch((error: unknown) => {
      // Hydration runs after restoreClient and may have populated only part
      // of the live cache. Do not publish that partial state.
      persister.shared.protectSnapshot(error);
    })
    .then(cacheRestoredResolve);
  return [unsubscribe, ready];
}

/**
 * Sends the writes that were made offline. A mutation restored from IndexedDB
 * is paused until something resumes it. `bindCacheToSession` calls this once
 * the cache is back and claimed for someone signed in; resumed with nobody
 * signed in, a write would only pause again. A create parked for longer than
 * the server remembers its key is not sent but kept for the person to decide
 * on (`setAsideExpiredWrites`). Where the tabs take turns (`sendInTurns`), the
 * turns send them, and the writes of the tabs closed meanwhile with them.
 */
export async function replayOfflineMutations(client: QueryClient): Promise<void> {
  setAsideExpiredWrites(client);
  const turns = turnsOf.get(client);
  if (turns) turns.start();
  else await client.resumePausedMutations();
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
onClearClientCaches(async (here) => {
  if (here) persister.shared.signsOut(queryClient.getQueryData(CACHE_OWNER_KEY));
  queryClient.clear();
  await persister.removeClient();
});
