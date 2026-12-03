import type { DehydratedState } from '@tanstack/vue-query';
import type { PersistedClient, Persister } from '@tanstack/query-persist-client-core';
import { CACHE_OWNER_KEY } from './cache-owner';
import { PENDING_IDS_KEY } from './pending-ids';
import { ownerOf, UNSAVED_KEY, type UnsavedWrite } from './unsaved-writes';

/** Where the cache is kept on the device. `createAsyncStoragePersister` put it there first: it must never change. */
const CACHE_STORAGE_KEY = 'REACT_QUERY_OFFLINE_CACHE';

/**
 * The device's IndexedDB, one string per key. `update` reads and writes in one
 * readwrite transaction, and IndexedDB runs those one at a time on a store,
 * whichever tab opened them.
 */
export interface DeviceStore {
  get(key: string): Promise<string | undefined>;
  update(key: string, updater: (stored: string | undefined) => string): Promise<void>;
  del(key: string): Promise<void>;
}

type DehydratedWrite = DehydratedState['mutations'][number];
type DehydratedQuery = DehydratedState['queries'][number];

/**
 * What tells one write from another across tabs. TanStack does not store a
 * mutation's id, so it is what the write is: its key, its queue, when it was
 * made and what it sends. Not its snapshot (`context`), which a carried write
 * loses (`acrossReleases`). Never logged: the variables hold amounts.
 */
const writeId = ({ mutationKey, scope, state }: DehydratedWrite): string =>
  JSON.stringify([mutationKey, scope?.id, state.submittedAt, state.variables]);

const sameKey = (a: readonly unknown[], b: readonly unknown[]): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

const queryOf = (client: PersistedClient, key: readonly unknown[]): DehydratedQuery | undefined =>
  client.clientState.queries.find(({ queryKey }) => sameKey(queryKey, key));

const unsavedOf = (client: PersistedClient): UnsavedWrite[] => {
  const list: unknown = queryOf(client, UNSAVED_KEY)?.state.data;
  return Array.isArray(list)
    ? list.filter((w): w is UnsavedWrite => typeof w === 'object' && w !== null)
    : [];
};

const pendingIdsOf = (query: DehydratedQuery | undefined): object | undefined => {
  const ids = query?.state.data;
  return typeof ids === 'object' && ids !== null ? ids : undefined;
};

/** Whose the cache says it is (`claimCache`), or `undefined` when it does not say. */
const ownerOfCache = (client: PersistedClient): unknown =>
  queryOf(client, CACHE_OWNER_KEY)?.state.data;

/** What a tab has had in its cache: what it would be wrong to bring back once it is gone. */
interface Held {
  writes: Set<string>;
  unsaved: Set<string>;
}

const hold = (held: Held, client: PersistedClient): void => {
  for (const write of client.clientState.mutations) held.writes.add(writeId(write));
  for (const write of unsavedOf(client)) held.unsaved.add(write.id);
};

/** A query of the cache being written with other data, or the other cache's when it has none. */
const withData = (
  main: DehydratedQuery | undefined,
  other: DehydratedQuery | undefined,
  data: unknown,
): DehydratedQuery | undefined => {
  const query = main ?? other;
  return query && { ...query, state: { ...query.state, data } };
};

/**
 * This tab's cache, with what only the other tabs had added to what is stored.
 *
 * Every tab saves the whole cache under one key. Saved as it is, a tab's cache
 * would replace another tab's writes parked offline, its unsaved list and its
 * pending ids, which exist nowhere else. So a save keeps what is stored that
 * this tab never had: the writes and the unsaved entries, by what they are,
 * and the pending ids, which only ever grow. What this tab had and has no
 * longer — a write that went out, an entry the person removed, what a claim
 * took away — it has let go of, and it stays gone.
 *
 * The cache is one person's (ADR 0011). A tab claimed for someone writes that
 * person's: its own answers, owner, time stamp and release, and of what is
 * stored only the writes and entries that name them, and the pending ids if
 * the stored cache was theirs too. A tab claimed for nobody does not decide
 * whose the cache is: when the stored one says, it stays as it was, and the
 * tab adds the writes and entries it has of that person's. Only when neither
 * says is everything kept, for the claim that follows to sort out, as for a
 * cache written before owners were kept.
 *
 * The writes are ordered by when they were made, so the journal's queue
 * replays them in that order on the next start; the unsaved list by when each
 * was refused, oldest first, as it keeps them.
 */
export function withOtherTabs(
  ours: PersistedClient,
  stored: PersistedClient | undefined,
  held: Held,
): PersistedClient {
  if (!stored) return ours;
  const owner = ownerOfCache(ours);
  const storedOwner = ownerOfCache(stored);
  const adopting = owner === undefined && storedOwner !== undefined;
  const person = adopting ? storedOwner : owner;
  const isTheirs = (variables: unknown) => person === undefined || ownerOf(variables) === person;
  const main = adopting ? stored : ours;

  const writes = [
    ...ours.clientState.mutations.filter((write) => !adopting || isTheirs(write.state.variables)),
    ...stored.clientState.mutations.filter(
      (write) => !held.writes.has(writeId(write)) && isTheirs(write.state.variables),
    ),
  ].sort((a, b) => a.state.submittedAt - b.state.submittedAt);

  const unsaved = withData(
    queryOf(main, UNSAVED_KEY),
    queryOf(adopting ? ours : stored, UNSAVED_KEY),
    [
      ...unsavedOf(ours).filter((w) => !adopting || isTheirs(w.variables)),
      ...unsavedOf(stored).filter((w) => !held.unsaved.has(w.id) && isTheirs(w.variables)),
    ].sort((a, b) => a.refusedAt - b.refusedAt),
  );

  const oursIds = adopting ? undefined : queryOf(ours, PENDING_IDS_KEY);
  const storedIds = storedOwner === person ? queryOf(stored, PENDING_IDS_KEY) : undefined;
  const pendingIds = withData(adopting ? storedIds : oursIds, adopting ? undefined : storedIds, {
    ...pendingIdsOf(storedIds),
    ...pendingIdsOf(oursIds),
  });

  const merged = [unsaved, pendingIds].filter((query) => query !== undefined);
  return {
    ...main,
    clientState: {
      ...main.clientState,
      mutations: writes,
      queries: [
        ...main.clientState.queries.filter(
          ({ queryKey }) => !sameKey(queryKey, UNSAVED_KEY) && !sameKey(queryKey, PENDING_IDS_KEY),
        ),
        ...merged,
      ],
    },
  };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/**
 * A stored cache as far as this release can read it. Another tab's cache is
 * read item by item: a write or a query it cannot read is left out, rather
 * than failing the restore or the save of everything else. Anything that is
 * not a cache at all is `undefined`, and the next save writes over it.
 */
const parse = (raw: string | undefined): PersistedClient | undefined => {
  if (raw === undefined) return undefined;
  let client: unknown;
  try {
    client = JSON.parse(raw);
  } catch {
    return undefined;
  }
  const state = isObject(client) ? client.clientState : undefined;
  if (!isObject(state) || !Array.isArray(state.mutations) || !Array.isArray(state.queries))
    return undefined;
  return {
    ...(client as PersistedClient),
    clientState: {
      mutations: state.mutations.filter(
        (write: unknown): write is DehydratedWrite => isObject(write) && isObject(write.state),
      ),
      queries: state.queries.filter(
        (query: unknown): query is DehydratedQuery =>
          isObject(query) && Array.isArray(query.queryKey) && isObject(query.state),
      ),
    },
  };
};

/**
 * This tab's persister over the device's one copy of the cache, which every
 * open tab writes (`withOtherTabs`). Reading what is stored and writing the
 * save are one transaction, so two tabs saving at the same moment — the page
 * hidden as the browser closes both — each keep the other's writes.
 *
 * What the tab restores it has had too: once it sends a restored write, the
 * write leaves the store.
 *
 * A save that fails is reported by its error's name alone: the cache holds
 * amounts. The next save writes the whole cache again.
 */
export function sharedWithOtherTabs(store: DeviceStore): Persister {
  const held: Held = { writes: new Set(), unsaved: new Set() };
  return {
    async restoreClient() {
      const stored = parse(await store.get(CACHE_STORAGE_KEY));
      if (stored) hold(held, stored);
      return stored;
    },
    async persistClient(client) {
      hold(held, client);
      try {
        await store.update(CACHE_STORAGE_KEY, (stored) =>
          JSON.stringify(withOtherTabs(client, parse(stored), held)),
        );
      } catch (error) {
        console.error(
          'Could not save the cache on the device',
          error instanceof Error ? error.name : 'unknown',
        );
      }
    },
    removeClient: () => store.del(CACHE_STORAGE_KEY),
  };
}
