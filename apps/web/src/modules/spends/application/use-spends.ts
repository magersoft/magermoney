import { computed, toValue, type ComputedRef, type MaybeRefOrGetter } from 'vue';
import { useQuery, useQueryClient, type QueryKey } from '@tanstack/vue-query';
import type { SpendDto } from '@magermoney/contracts';
import { useAccounts } from '@/modules/accounts';
import { ApiError } from '@/shared/api/client';
import { connectionOf, isLateAt } from '@/shared/api/connection';
import { useApi } from '@/shared/api/use-api';
import { spendsApi, type SpendsSince } from '../infrastructure/spends-api';
import {
  latestSpends,
  SPENDS_KEY,
  spendsSinceKey,
  startedAt,
  useListsVersion,
} from './spend-lists';

/**
 * The Spends on the server, whole. The accounts say whether there are any: without one
 * nothing is asked for. An answer that does not say may hide some.
 *
 * The list is of the balances it was asked for after: their latest entries are in its
 * key. A balance with a newer entry has no list until it is read again, and one of
 * before it is never put beside it. What the page of a Budget has read since is in it too
 * (`latestSpends`).
 */
export function useSpends(since: MaybeRefOrGetter<SpendsSince>): {
  /**
   * Null when there is no list to count by: it never came, or the server has refused the
   * last reading of it. Without a connection the one on the device is as good as the rest.
   */
  spends: ComputedRef<SpendDto[] | null>;
  /**
   * The first answer is on its way. False while the request waits for a connection, and
   * once the server has been silent for too long: that is told of, and asked about again.
   */
  isLoading: ComputedRef<boolean>;
  /** What a region of the screen asks again. */
  keys: () => readonly QueryKey[];
} {
  const api = spendsApi(useApi());
  const client = useQueryClient();
  const version = useListsVersion(client);
  const { accounts } = useAccounts();
  const spent = computed(() => accounts.value.filter((a) => a.hasSpends !== false));
  const some = computed(() => spent.value.length > 0);
  const after = computed(() =>
    spent.value
      .map(({ id, current }) => `${id} ${current?.id} ${current?.version}`)
      .sort()
      .join(),
  );
  // A new month can start offline. A wider saved list still covers
  // both dates, but only for the exact same balance versions.
  const connection = connectionOf(client);
  const range = computed(() => {
    const wanted = toValue(since);
    if (
      connection.value === 'offline' &&
      !client.getQueryData([...spendsSinceKey(wanted), after.value])
    ) {
      for (const [key, list] of client.getQueriesData({ queryKey: SPENDS_KEY })) {
        if (!list || key[2] === 'one' || key[3] !== after.value) continue;
        const saved = key[2] as SpendsSince;
        if (
          saved.from <= wanted.from &&
          Date.parse(saved.knownAfter) <= Date.parse(wanted.knownAfter)
        )
          return saved;
      }
    }
    return wanted;
  });
  const key = computed(() => spendsSinceKey(range.value));
  const query = useQuery(
    computed(() => {
      const [of, asked, lists] = [after.value, range.value, key.value];
      return {
        queryKey: [...lists, of],
        queryFn: async () => {
          const list = await api.all(
            asked,
            spent.value.some((a) => a.hasSpends),
          );
          /* The ones of older balances are of no use to anybody now. */
          client.removeQueries({
            queryKey: lists,
            predicate: (q) =>
              !q.isActive() &&
              q.queryKey.at(-1) !== of &&
              q.state.fetchStatus === 'idle' &&
              startedAt(q) < list.startedAt,
          });
          return list;
        },
        select: () => ({ of }),
        enabled: some.value,
      };
    }),
  );
  /* The query learns of new balances a moment after they are here. */
  const behind = computed(() => query.data.value && query.data.value.of !== after.value);
  const refused = computed(() => query.error.value instanceof ApiError);
  return {
    spends: computed(() => {
      if (!some.value) return [];
      if (behind.value || refused.value || !query.data.value) return null;
      void version.value;
      return latestSpends(client, toValue(since));
    }),
    /* Called off by a write that is going out, it is read again after it. */
    isLoading: computed<boolean>(
      () =>
        some.value &&
        !isLateAt(client, [...key.value, after.value]) &&
        (!!behind.value || (query.isPending.value && query.fetchStatus.value !== 'paused')),
    ),
    keys: () => (some.value ? [[...key.value, after.value]] : []),
  };
}
