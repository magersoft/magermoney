import { computed, onScopeDispose, readonly, shallowRef, watch, type Ref } from 'vue';
import { useQueryClient, type Query } from '@tanstack/vue-query';
import { CURRENCIES_KEY } from '@/modules/currencies';
import { PROFILE_KEY } from '@/modules/profile';
import { RATES_KEY } from '@/modules/rates/offline';
import { connectionOf, receivedAt, RECEIVED_KEY } from '@/shared/api/connection';
import { OFFLINE_KEY } from '@/shared/api/pending-ids';

/** `old`: there is a connection, and what is on the screen still comes from long ago. */
export type MarkState = 'offline' | 'unreachable' | 'old';
export interface Mark {
  state: MarkState;
  /** When the server gave the oldest of what the screen is made of; `null` when it is not known. */
  at: number | null;
}

/** A drop shorter than this is never shown, and neither is a connection that comes back for a moment. */
export const SHOW_AFTER = 3000;
export const HIDE_AFTER = 1500;
/** One lost request is not a silent server: the app asks again before it says so, and goes on asking. */
const ASK_FIRST = 1000;
export const ASK_EVERY = 15_000;
export const OLD_AFTER = 60 * 60 * 1000;
/** A screen's reads go and come in a few steps: wait for the last of them. */
const SETTLE = 150;
const MINUTE = 60_000;

/** No money in it: a rate says its own age, and the rest is bookkeeping or the profile. */
const APART = new Set<unknown>(
  [OFFLINE_KEY, RECEIVED_KEY, RATES_KEY, CURRENCIES_KEY, PROFILE_KEY].map(([first]) => first),
);

export function useConnectionMark(): {
  mark: Readonly<Ref<Mark | null>>;
  /** To the minute: at midnight «12:40» stops being enough. */
  now: Readonly<Ref<number>>;
} {
  const client = useQueryClient();
  const cache = client.getQueryCache();
  const connection = connectionOf(client);

  /*
   * A screen is as old as the oldest answer it is made of. One without any
   * money, such as Settings, is made of the profile.
   */
  const screenAt = (): number | null => {
    const shown = cache.findAll({
      type: 'active',
      predicate: (query: Query) => query.state.data !== undefined,
    });
    const money = shown.filter(({ queryKey }) => !APART.has(queryKey[0]));
    const from = money.length
      ? money
      : shown.filter(({ queryKey }) => queryKey[0] === PROFILE_KEY[0]);
    const times = from.map((query) => receivedAt(client, query));
    return times.length === 0 || times.includes(null) ? null : Math.min(...(times as number[]));
  };

  const at = shallowRef(screenAt());
  const now = shallowRef(Date.now());
  let settle: ReturnType<typeof setTimeout> | undefined;
  const look = () => {
    clearTimeout(settle);
    settle = setTimeout(() => {
      now.value = Date.now();
      at.value = screenAt();
    }, SETTLE);
  };
  onScopeDispose(cache.subscribe(look));

  const state = computed<MarkState | null>(() => {
    if (connection.value !== 'online') return connection.value;
    return at.value !== null && now.value - at.value > OLD_AFTER ? 'old' : null;
  });

  /* An app opened without a network says so at once: there is nothing on the screen to blink yet. */
  const mark = shallowRef<Mark | null>(
    state.value === 'offline' ? { state: 'offline', at: at.value } : null,
  );
  let turn: ReturnType<typeof setTimeout> | undefined;
  let next: MarkState | null | undefined;
  watch([state, at], () => {
    if (state.value === (mark.value?.state ?? null)) {
      clearTimeout(turn);
      next = undefined;
      if (mark.value) mark.value = { ...mark.value, at: at.value };
      return;
    }
    if (next === state.value) return;
    clearTimeout(turn);
    next = state.value;
    turn = setTimeout(
      () => {
        next = undefined;
        mark.value = state.value && { state: state.value, at: at.value };
      },
      state.value === null ? HIDE_AFTER : SHOW_AFTER,
    );
  });

  /*
   * Nothing tells the app that the server is back, or that an open screen has
   * grown old. The profile is what it asks with: no screen draws a wait for it.
   */
  const refresh = () =>
    client.refetchQueries({ type: 'active', stale: true }, { cancelRefetch: false });
  const ask = () => client.refetchQueries({ queryKey: PROFILE_KEY }, { cancelRefetch: false });
  let asking: ReturnType<typeof setTimeout> | undefined;
  let askedAt = -Infinity;
  /* At once the first time, then at its own pace, even if the profile alone keeps being answered. */
  const askNext = () => {
    asking = setTimeout(
      () => {
        askedAt = Date.now();
        if (!document.hidden) void ask();
        askNext();
      },
      Math.max(ASK_FIRST, askedAt + ASK_EVERY - Date.now()),
    );
  };
  watch(
    state,
    (is, was) => {
      clearTimeout(asking);
      if (is === 'unreachable') askNext();
      else if (is === 'old' || was === 'unreachable') void refresh();
    },
    { immediate: true },
  );

  const minute = setInterval(look, MINUTE);
  onScopeDispose(() => {
    clearTimeout(settle);
    clearTimeout(turn);
    clearTimeout(asking);
    clearInterval(minute);
  });

  return { mark: readonly(mark) as Readonly<Ref<Mark | null>>, now: readonly(now) };
}
