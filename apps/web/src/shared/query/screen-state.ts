import { computed, onScopeDispose, shallowRef, type ComputedRef } from 'vue';
import { useQueryClient, type Query } from '@tanstack/vue-query';
import { isNetworkFailure } from '@/shared/api/client';

/**
 * What a screen built from queries can show right now.
 *
 * - `ready` — its data is there.
 * - `loading` — not yet, and a request is on its way.
 * - `failed` — the server refused a request; trying again is the way forward.
 * - `offline` — nothing is on its way because the API cannot be reached, and
 *   there is no saved answer to show.
 * - `missing` — every request answered, and the screen still cannot be built
 *   from the answers (a currency without rates, say). Waiting will not help.
 *
 * The last two are why this exists. Asked only "loading?" and "error?", a
 * screen whose data is not coming shows its skeleton for ever: with
 * `networkMode: 'offlineFirst'` a request with nothing cached makes one attempt
 * offline and then pauses, which is neither, and a screen built from answers
 * that cannot be combined is neither too.
 */
export type ScreenState = 'ready' | 'loading' | 'failed' | 'offline' | 'missing';

/**
 * The worst way a request ended: `network` when it never reached the API,
 * `server` when the API answered with a refusal. `server` wins over `network`:
 * a refusal does not go away when the connection comes back.
 */
export type RequestError = 'none' | 'network' | 'server';

export interface ScreenSignals {
  /** The screen has what it needs to draw itself. */
  ready: boolean;
  /**
   * A request the screen is built from failed. It outranks data that did
   * arrive, because a screen whose numbers are derived from several answers
   * at once is wrong, not incomplete, when one of them is missing.
   */
  failed: boolean;
  /** Something may still arrive: a request is in flight, or the saved cache is still being read back. */
  fetching: boolean;
  /** A request is waiting for the connection. */
  paused: boolean;
  /**
   * How the requests on screen ended, including the ones under the screen's
   * own (the currency list behind the rates). Only `failed` says the screen's
   * own failed; this says why, and catches the rest.
   */
  error: RequestError;
}

export function screenState(s: ScreenSignals): ScreenState {
  /*
   * A failure the screen did not name counts only once nothing else is on its
   * way, and never over data that arrived: until then it may not be one this
   * screen needed.
   */
  const broken = s.failed || (!s.ready && !s.fetching && s.error !== 'none');
  if (broken) return s.error === 'network' ? 'offline' : 'failed';
  if (s.ready) return 'ready';
  if (s.fetching) return 'loading';
  return s.paused ? 'offline' : 'missing';
}

/** `server` as soon as one request was refused; `network` when every failure never reached the API. */
function worstError(queries: readonly Query[]): RequestError {
  let worst: RequestError = 'none';
  for (const q of queries) {
    if (q.state.status !== 'error') continue;
    if (!isNetworkFailure(q.state.error)) return 'server';
    worst = 'network';
  }
  return worst;
}

/**
 * The screen's state, from what it knows about itself and what the query cache
 * knows about every request on screen.
 *
 * The screen says whether it can draw itself and whether a list it names has
 * failed. Whether anything is still on its way is the cache's to say, over
 * every query some mounted component is observing (`type: 'active'`) — the
 * same "what this screen shows" `useScreenRefresh` reloads — so the lists
 * under the screen's own, which it never names, count too.
 */
export function useScreenState(screen: {
  ready: () => boolean;
  failed: () => boolean;
}): ComputedRef<ScreenState> {
  const client = useQueryClient();
  const cache = client.getQueryCache();
  /*
   * The cache tells its listeners that something changed, not what; a counter
   * is how a computed hears it. The states themselves are read fresh each time.
   */
  const version = shallowRef(0);
  const unsubscribe = cache.subscribe(() => {
    version.value += 1;
  });
  onScopeDispose(unsubscribe);

  return computed(() => {
    void version.value;
    const active = cache.findAll({ type: 'active' });
    return screenState({
      ready: screen.ready(),
      failed: screen.failed(),
      /* Restoring the saved cache holds every query back, and the answer may be in it. */
      fetching:
        client.isRestoring?.value === true ||
        active.some((q) => q.state.fetchStatus === 'fetching'),
      paused: active.some((q) => q.state.fetchStatus === 'paused'),
      error: worstError(active),
    });
  });
}
