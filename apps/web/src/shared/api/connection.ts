import { onlineManager, type Query, type QueryClient } from '@tanstack/vue-query';
import { computed, shallowRef, type ComputedRef } from 'vue';
import { ApiError, isNetworkFailure } from './client';

/**
 * `offline`: the device says it has no network, and nothing has come since. `unreachable`: it has one, and
 * the last request got no answer all the same.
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

const known = new WeakMap<QueryClient, ComputedRef<Connection>>();

/**
 * The connection as this client's own requests show it, followed from the
 * first call on. The app's client is followed from the start (`app/query.ts`),
 * so that no answer comes unnoticed.
 */
export function connectionOf(client: QueryClient): ComputedRef<Connection> {
  const before = known.get(client);
  if (before) return before;

  const online = shallowRef(onlineManager.isOnline());
  const silent = shallowRef(false);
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
    if (event.type !== 'updated') return;
    const { action, query } = event;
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
  known.set(client, connection);
  return connection;
}

/** When the server gave this answer. `null` when it is not known: no date is better than a guess. */
export const receivedAt = (client: QueryClient, query: Query): number | null =>
  client.getQueryData<Received>(RECEIVED_KEY)?.[query.queryHash] ?? null;
