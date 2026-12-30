import { computed, onScopeDispose, shallowRef } from 'vue';
import { useQueryClient, type Query, type QueryKey } from '@tanstack/vue-query';
import { isNetworkFailure } from '@/shared/api/client';
import { connectionOf, isLate } from '@/shared/api/connection';
import { TELL_AFTER } from '@/shared/api/read-time';

export type ScreenState = 'ready' | 'loading' | 'failed' | 'offline' | 'missing';
export type RequestError = 'none' | 'network' | 'server';

export interface ScreenSignals {
  ready: boolean;
  failed: boolean;
  fetching: boolean;
  /** It is still being asked for, and the server has been silent for too long. */
  late?: boolean;
  paused: boolean;
  error: RequestError;
}

/** A saved answer wins over its refresh. Only a read without data can block its region. */
export function screenState(s: ScreenSignals): ScreenState {
  if (s.ready) return 'ready';
  if (s.failed || (!s.fetching && s.error !== 'none'))
    return s.error === 'network' ? 'offline' : 'failed';
  if (s.late) return 'offline';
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
 * For the button that asks again: it is back once the server has been silent
 * long enough to say so again, and a little later, for a new request to be
 * late by then.
 */
export async function forAWhile(asking: Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const enough = new Promise((resolve) => (timer = setTimeout(resolve, TELL_AFTER + 500)));
  try {
    await Promise.race([asking, enough]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Track only the reads this region needs. A dependent list gets its own region.
 * Aggregate screens can supply readiness when the answers need to form a model.
 */
export function useReadRegion(options: {
  keys?: () => readonly QueryKey[];
  ready?: () => boolean;
  failed?: () => boolean;
  /**
   * For the screen of one record: whether the list has it. One it lacks may have been
   * written since, here or on another device, so «no such record» is said only by a list
   * that is not being asked for again. Once that has been read it is final: a later reading
   * behind the screen does not take it back.
   */
  has?: () => boolean;
}) {
  const client = useQueryClient();
  const cache = client.getQueryCache();
  const connection = connectionOf(client);
  const version = shallowRef(0);
  const opened = Date.now();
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
  /** Read before this screen was opened, too long ago, and asked for again. */
  const outdated = (q: Query) =>
    q.state.fetchStatus !== 'idle' && q.state.dataUpdatedAt < opened && q.isStale();
  /** What there is to say of a record that the lists here lack: nothing, while they are old. */
  const lacking = (queries: readonly Query[]): ScreenState | undefined => {
    if (options.has?.() !== false) return undefined;
    const old = queries.filter(
      (q) => q.state.isInvalidated || q.state.status === 'error' || outdated(q),
    );
    if (old.length === 0) return undefined;
    if (old.some((q) => q.state.fetchStatus === 'paused' || isLate(client, q))) return 'offline';
    if (old.some((q) => q.state.fetchStatus === 'fetching')) return 'loading';
    return old.some((q) => q.state.error && !isNetworkFailure(q.state.error))
      ? 'failed'
      : 'offline';
  };
  const result = computed(() => {
    const queries = reads.value;
    const pending = queries.filter((q) => q.state.data === undefined);
    const error = worstError(pending);
    const state = screenState({
      ready:
        options.ready?.() ??
        (queries.length > 0 && queries.length === options.keys?.().length && pending.length === 0),
      failed: error !== 'none' && (options.keys !== undefined || options.failed?.() === true),
      fetching:
        client.isRestoring?.value === true ||
        pending.some((q) => q.state.fetchStatus === 'fetching'),
      late: pending.some((q) => isLate(client, q)),
      paused: pending.some((q) => q.state.fetchStatus === 'paused'),
      error,
    });
    return (state === 'ready' && lacking(queries)) || state;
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

  /* What is still on its way is waited for and not asked twice. */
  async function retry() {
    if (retrying.value) return;
    retryState.value = state.value;
    try {
      await forAWhile(client.refetchQueries(filters(), { cancelRefetch: false }));
    } finally {
      retryState.value = undefined;
    }
  }

  return { state, retry, retrying, refreshFailed };
}
