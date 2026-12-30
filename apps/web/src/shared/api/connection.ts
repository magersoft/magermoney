import {
  hashKey,
  onlineManager,
  type Query,
  type QueryClient,
  type QueryKey,
  type QueryPersister,
} from '@tanstack/vue-query';
import { computed, shallowReactive, shallowRef, type ComputedRef, type ShallowRef } from 'vue';
import { ApiError, isNetworkFailure } from './client';
import type { ReadWatch } from './read-time';

/**
 * `offline`: the device says it has no network, and nothing has come since. `unreachable`: it has one, and
 * the last request got no answer all the same, or has been waiting for one too long.
 */
export type Connection = 'online' | 'offline' | 'unreachable';

/**
 * When the server gave each answer in the cache, by query hash.
 * `dataUpdatedAt` cannot say it: an optimistic patch moves it too. Not under
 * `OFFLINE_KEY`, so it is persisted with the answers and goes with them: at
 * sign-out, for another account and at a release.
 */
export const RECEIVED_KEY = ['received'] as const;
export type Received = Readonly<Record<string, number>>;

/** Nobody answered, or only a gateway did, to say that nobody is behind it. */
const isSilence = (error: unknown): boolean =>
  isNetworkFailure(error) || (error instanceof ApiError && [502, 503, 504].includes(error.status));

interface Followed {
  connection: ComputedRef<Connection>;
  online: ShallowRef<boolean>;
  silent: ShallowRef<boolean>;
  /** The queries whose request is on its way and has waited too long. */
  late: Set<Query>;
}
const known = new WeakMap<QueryClient, Followed>();

/**
 * The connection as this client's own requests show it, followed from the
 * first call on. The app's client is followed from the start (`app/query.ts`),
 * so that no answer comes unnoticed.
 */
export const connectionOf = (client: QueryClient): ComputedRef<Connection> =>
  follow(client).connection;

function follow(client: QueryClient): Followed {
  const before = known.get(client);
  if (before) return before;

  const online = shallowRef(onlineManager.isOnline());
  const silent = shallowRef(false);
  const late = shallowReactive(new Set<Query>());
  onlineManager.subscribe((now) => {
    online.value = now;
    /* What failed without a network says nothing of the server. */
    silent.value = false;
  });

  /* Nothing subscribes to the times, so TanStack would collect them before the answers they are of. */
  client.setQueryDefaults(RECEIVED_KEY, { gcTime: Number.POSITIVE_INFINITY });
  const cache = client.getQueryCache();
  const askedOffline = new WeakSet<Query>();
  cache.subscribe((event) => {
    if (event.type === 'removed') late.delete(event.query);
    if (event.type !== 'updated') return;
    const { action, query } = event;
    if (action.type === 'failed' || query.state.fetchStatus === 'idle') late.delete(query);
    if (action.type === 'fetch') {
      if (online.value) askedOffline.delete(query);
      else askedOffline.add(query);
    } else if (action.type === 'success' && !action.manual) {
      silent.value = false;
      /*
       * A device can be wrong about its network. One that is without any gets no
       * answer to what it asks. The whole app is told, not this line alone: the
       * queue and the forms wait for the same word.
       */
      if (askedOffline.has(query)) onlineManager.setOnline(true);
      client.setQueryData<Received>(RECEIVED_KEY, (at) => ({
        ...Object.fromEntries(Object.entries(at ?? {}).filter(([hash]) => cache.get(hash))),
        [query.queryHash]: query.state.dataUpdatedAt,
      }));
    } else if (action.type === 'failed' || action.type === 'error') {
      if (isSilence(action.error)) silent.value = online.value;
      else if (action.error instanceof ApiError) silent.value = false;
    }
  });

  const connection = computed<Connection>(() =>
    !online.value ? 'offline' : silent.value ? 'unreachable' : 'online',
  );
  const followed = { connection, online, silent, late };
  known.set(client, followed);
  return followed;
}

/** Its request is on its way, and has been for too long without a word of the server. */
export const isLate = (client: QueryClient, query: Query): boolean =>
  follow(client).late.has(query);

/** The same of a query known by its key, which may be too new for the cache to have it yet. */
export const isLateAt = (client: QueryClient, key: QueryKey): boolean =>
  [...follow(client).late].some((query) => query.queryHash === hashKey(key));

/**
 * Whose request is being made. The transport knows no queries, and TanStack no
 * requests, but each attempt calls its query's `queryFn` through here, and that
 * calls the transport before it waits for anything.
 */
let asking: Query | undefined;
/** The `persister` of every query, which is TanStack's word for what stands around `queryFn`. It keeps nothing. */
export const tellWhoAsks: QueryPersister = (read, context, query) => {
  asking = query;
  try {
    return read(context);
  } finally {
    asking = undefined;
  }
};

/**
 * For a read of several requests, called before it waits for anything: what is asked
 * through the answer is known as the same query's, however late it goes out.
 */
export function sameRead(): <T>(ask: () => T) => T {
  const query = asking;
  return (ask) => {
    const before = asking;
    asking = query;
    try {
      return ask();
    } finally {
      asking = before;
    }
  };
}

/** For `createApiClient`: a read that waits too long is known here without being ended. */
export function watchReads(client: QueryClient): () => ReadWatch {
  const { online, silent, late } = follow(client);
  return () => {
    const query = asking;
    /* One that signed out or was cancelled since says nothing: its request may still hang. */
    const wanted = () =>
      query !== undefined &&
      query.state.fetchStatus !== 'idle' &&
      client.getQueryCache().get(query.queryHash) === query;
    return {
      wanted,
      late() {
        if (!wanted()) return;
        late.add(query!);
        silent.value = online.value;
      },
      heard() {
        if (!wanted()) return;
        late.delete(query!);
        silent.value = false;
      },
    };
  };
}

/** When the server gave this answer. `null` when it is not known: no date is better than a guess. */
export const receivedAt = (client: QueryClient, query: Query): number | null =>
  client.getQueryData<Received>(RECEIVED_KEY)?.[query.queryHash] ?? null;
