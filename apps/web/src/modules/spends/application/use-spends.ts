import { computed, toValue, type ComputedRef, type MaybeRefOrGetter } from 'vue';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import type { SpendDto } from '@magermoney/contracts';
import { ACCOUNTS_KEY, useAccounts } from '@/modules/accounts';
import { ApiError } from '@/shared/api/client';
import { isLateAt } from '@/shared/api/connection';
import { useApi } from '@/shared/api/use-api';
import { spendsApi, type SpendsSince } from '../infrastructure/spends-api';

/**
 * Under the key of the accounts, so that whatever reads the balances again reads the
 * Spends too: a new balance beside an old list of what was bought would pass a purchase
 * for a charge that has gone.
 */
export const SPENDS_KEY = [...ACCOUNTS_KEY, 'spends'] as const;

/**
 * The Spends on the server, whole. The accounts say whether there are any: without one
 * nothing is asked for. An answer that does not say may hide some.
 *
 * The list is of the balances it was asked for after: their latest entries are in its
 * key. A balance with a newer entry has no list until it is read again, and one of
 * before it is never put beside it.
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
} {
  const api = spendsApi(useApi());
  const client = useQueryClient();
  const { accounts } = useAccounts();
  const spent = computed(() => accounts.value.filter((a) => a.hasSpends !== false));
  const some = computed(() => spent.value.length > 0);
  const after = computed(() =>
    spent.value
      .map(({ id, current }) => `${id} ${current?.id} ${current?.version}`)
      .sort()
      .join(),
  );
  const key = computed(() => [...SPENDS_KEY, toValue(since)]);
  const query = useQuery(
    computed(() => {
      const [of, asked, lists] = [after.value, toValue(since), key.value];
      return {
        queryKey: [...lists, of],
        queryFn: async () => {
          const list = await api.since(
            asked,
            spent.value.some((a) => a.hasSpends),
          );
          /* The ones of older balances are of no use to anybody now. */
          client.removeQueries({
            queryKey: lists,
            predicate: (q) => !q.isActive() && q.queryKey.at(-1) !== of,
          });
          return list;
        },
        select: (list: SpendDto[]) => ({ of, list }),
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
      return behind.value || refused.value ? null : (query.data.value?.list ?? null);
    }),
    /* Called off by a write that is going out, it is read again after it. */
    isLoading: computed<boolean>(
      () =>
        some.value &&
        !isLateAt(client, [...key.value, after.value]) &&
        (!!behind.value || (query.isPending.value && query.fetchStatus.value !== 'paused')),
    ),
  };
}
