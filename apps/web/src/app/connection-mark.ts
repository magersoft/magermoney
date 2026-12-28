import {
  computed,
  onActivated,
  onDeactivated,
  onScopeDispose,
  readonly,
  shallowRef,
  watch,
  type Ref,
} from 'vue';
import { useQueryClient, type Query } from '@tanstack/vue-query';
import { CURRENCIES_KEY } from '@/modules/currencies';
import { PROFILE_KEY } from '@/modules/profile';
import { RATES_KEY } from '@/modules/rates/offline';
import { connectionOf, receivedAt, RECEIVED_KEY } from '@/shared/api/connection';
import { OFFLINE_KEY } from '@/shared/api/pending-ids';
import { isOnScreen } from './screen-reads';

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
/** Between two tries to renew what is old: a server that refuses is asked less and less. */
const OLD_EVERY = [1, 2, 5, 15].map((minutes) => minutes * MINUTE);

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
   * A screen is as old as the oldest answer it is made of, and what the shell
   * reads for itself is not one of them. A screen without any money, such as
   * Settings, is made of the profile, which the app reads for all of them; one
   * whose money never came is made of nothing.
   */
  const screenAt = (): number | null => {
    const reads = cache.findAll({ type: 'active' });
    const money = reads.filter((query) => !APART.has(query.queryKey[0]) && isOnScreen(query));
    const from = money.length
      ? money
      : reads.filter(({ queryKey }) => queryKey[0] === PROFILE_KEY[0]);
    const times = from
      .filter(({ state }) => state.data !== undefined)
      .map((query) => receivedAt(client, query));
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
  const follow = () => {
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
  };
  /* At once too: the server may have been silent before this app was built. */
  watch([state, at], follow, { immediate: true });

  /** How many times in a row what is old was asked for: an answer ends the count, as nothing is old then. */
  let misses = 0;

  /*
   * Nothing tells the app that the server is back, or that an open screen has
   * grown old, so it asks by itself for as long as somebody looks at it: not in
   * the background, and not behind the lock, where `KeepAlive` holds this app.
   *
   * A silent server is asked with the profile, for which no screen draws a wait.
   * What is old is read anew by its age and not by `stale`: TanStack marks that
   * by a timer, and the timers of a device that slept stood still with it.
   */
  const away = shallowRef(false);
  onDeactivated(() => (away.value = true));
  /** Somebody is back, which is reason enough to try again without a long pause. */
  const back = () => {
    misses = 0;
    look();
  };
  onActivated(() => {
    away.value = false;
    back();
  });
  const hidden = shallowRef(document.hidden);
  const turned = () => {
    hidden.value = document.hidden;
    if (!hidden.value) back();
  };
  document.addEventListener('visibilitychange', turned);
  onScopeDispose(() => document.removeEventListener('visibilitychange', turned));

  const isOld = (query: Query) =>
    query.isActive() && Date.now() - (receivedAt(client, query) ?? 0) > OLD_AFTER;
  /*
   * One request each: the next try is this one's retry. One that is on its way
   * already is waited for, or a server slower than the pace would never be heard.
   */
  let own = false;
  const askOnce = async (queries: Query[]) => {
    own = true;
    const answers = queries
      .filter((query) => !query.isDisabled())
      .map((query) => {
        const { options } = query;
        const answer = query.fetch({ ...options, retry: false }, { cancelRefetch: false });
        /* The attempt has taken what it needs, and the next one may be a person's. */
        query.setOptions(options);
        return answer;
      });
    own = false;
    await Promise.allSettled(answers);
  };
  const asks = {
    unreachable: {
      first: ASK_FIRST,
      every: () => ASK_EVERY,
      last: -Infinity,
      ask: () => askOnce(cache.findAll({ queryKey: PROFILE_KEY })),
    },
    old: {
      first: 0,
      every: () => OLD_EVERY[Math.min(Math.max(misses, 1), OLD_EVERY.length) - 1]!,
      last: -Infinity,
      ask: async () => {
        await askOnce(cache.findAll({ predicate: isOld }));
        misses += 1;
      },
    },
  };
  let asking: ReturnType<typeof setTimeout> | undefined;
  /*
   * At once the first time, then at its own pace, even if the profile alone keeps
   * being answered. Never later than that pace: the clock can be put back.
   */
  const askNext = (is: keyof typeof asks) => {
    clearTimeout(asking);
    const { first, last, ask } = asks[is];
    const every = asks[is].every();
    const wait = Math.min(every, Math.max(first, last + every - Date.now()));
    const mine = setTimeout(async () => {
      asks[is].last = Date.now();
      await ask();
      if (asking === mine) askNext(is);
    }, wait);
    asking = mine;
  };
  /*
   * Whatever else is read is read for a person: they opened a screen, pressed
   * «Повторить» or came back. That is a try too, and the pauses start over.
   */
  const startOver = () => {
    misses = 1;
    asks.old.last = Date.now();
    if (state.value === 'old' && !away.value && !hidden.value) askNext('old');
  };
  onScopeDispose(
    cache.subscribe((event) => {
      if (event.type === 'updated' && event.action.type === 'fetch' && !own) startOver();
    }),
  );
  watch(
    [state, () => away.value || hidden.value] as const,
    ([is, idle], [was]) => {
      clearTimeout(asking);
      asking = undefined;
      /* What was read before it grew old is no try to renew it. */
      if (is === 'old' && was !== 'old' && Date.now() - asks.old.last > OLD_EVERY[0]!) misses = 0;
      if (!idle && (is === 'unreachable' || is === 'old')) askNext(is);
      if (is !== 'unreachable' && was === 'unreachable')
        void client.refetchQueries({ type: 'active', stale: true }, { cancelRefetch: false });
    },
    { immediate: true },
  );

  const minute = setInterval(look, MINUTE);
  onScopeDispose(() => {
    clearTimeout(settle);
    clearTimeout(turn);
    clearTimeout(asking);
    asking = undefined;
    clearInterval(minute);
  });

  return { mark: readonly(mark) as Readonly<Ref<Mark | null>>, now: readonly(now) };
}
