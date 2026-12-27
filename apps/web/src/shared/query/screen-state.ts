import { computed, onScopeDispose, shallowRef } from 'vue';
import { useQueryClient, type Query, type QueryKey } from '@tanstack/vue-query';
import { isNetworkFailure } from '@/shared/api/client';
import { connectionOf } from '@/shared/api/connection';

export type ScreenState = 'ready' | 'loading' | 'failed' | 'offline' | 'missing';
export type RequestError = 'none' | 'network' | 'server';

export interface ScreenSignals {
  ready: boolean;
  failed: boolean;
  fetching: boolean;
  paused: boolean;
  error: RequestError;
}

/** A saved answer wins over its refresh. Only a read without data can block its region. */
export function screenState(s: ScreenSignals): ScreenState {
  if (s.ready) return 'ready';
  if (s.failed || (!s.fetching && s.error !== 'none'))
    return s.error === 'network' ? 'offline' : 'failed';
  if (s.fetching) return 'loading';
  return s.paused ? 'offline' : 'missing';
}

function worstError(queries: readonly Query[]): RequestError {
  let worst: RequestError = 'none';
  for (const q of queries) {
    if (q.state.data !== undefined || q.state.status !== 'error') continue;
    if (!isNetworkFailure(q.state.error)) return 'server';
    worst = 'network';
  }
  return worst;
}

export const hasReadProblem = (state: ScreenState) =>
  state === 'failed' || state === 'offline' || state === 'missing';

/**
 * Track only the reads this region needs. A dependent list gets its own region.
 * Aggregate screens can supply readiness when the answers need to form a model.
 */
export function useReadRegion(options: {
  keys?: () => readonly QueryKey[];
  ready?: () => boolean;
  failed?: () => boolean;
}) {
  const client = useQueryClient();
  const cache = client.getQueryCache();
  const connection = connectionOf(client);
  const version = shallowRef(0);
  onScopeDispose(
    cache.subscribe(() => {
      version.value += 1;
    }),
  );

  const filters = () => {
    const keys = options.keys?.();
    const hashes =
      keys && new Set(keys.map((queryKey) => cache.find({ queryKey, exact: true })?.queryHash));
    return {
      type: 'active' as const,
      ...(hashes ? { predicate: (query: Query) => hashes.has(query.queryHash) } : {}),
    };
  };

  const reads = computed(() => {
    void version.value;
    return cache.findAll(filters());
  });
  const result = computed(() => {
    const queries = reads.value;
    const pending = queries.filter((q) => q.state.data === undefined);
    const error = worstError(pending);
    return screenState({
      ready:
        options.ready?.() ??
        (queries.length > 0 && queries.length === options.keys?.().length && pending.length === 0),
      failed: error !== 'none' && (options.keys !== undefined || options.failed?.() === true),
      fetching:
        client.isRestoring?.value === true ||
        pending.some((q) => q.state.fetchStatus === 'fetching'),
      paused: pending.some((q) => q.state.fetchStatus === 'paused'),
      error,
    });
  });
  const retryState = shallowRef<ScreenState>();
  const retrying = computed(() => retryState.value !== undefined);
  const state = computed(() => retryState.value ?? result.value);
  /* Without a network or a server the shell says so for every screen at once (`ConnectionMark`). */
  const refreshFailed = computed(
    () =>
      state.value === 'ready' &&
      connection.value === 'online' &&
      reads.value.some((q) => q.state.data !== undefined && q.state.status === 'error'),
  );

  async function retry() {
    if (retrying.value) return;
    retryState.value = state.value;
    try {
      await client.refetchQueries(filters());
    } finally {
      retryState.value = undefined;
    }
  }

  return { state, retry, retrying, refreshFailed };
}
