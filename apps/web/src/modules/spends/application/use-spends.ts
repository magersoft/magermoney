import { computed, toValue, type ComputedRef, type MaybeRefOrGetter } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import type { SpendDto } from '@magermoney/contracts';
import { ACCOUNTS_KEY, useAccounts } from '@/modules/accounts';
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
 */
export function useSpends(since: MaybeRefOrGetter<SpendsSince>): {
  /** Null when the list never came. */
  spends: ComputedRef<SpendDto[] | null>;
  /** The first answer is on its way; false while the request waits for a connection. */
  isLoading: ComputedRef<boolean>;
} {
  const api = spendsApi(useApi());
  const { accounts } = useAccounts();
  const some = computed(() => accounts.value.some((a) => a.hasSpends !== false));
  const query = useQuery({
    queryKey: computed(() => [...SPENDS_KEY, toValue(since)] as const),
    queryFn: () => api.since(toValue(since)),
    enabled: some,
  });
  return {
    spends: computed(() => (some.value ? (query.data.value ?? null) : [])),
    /* Called off by a write that is going out, it is read again after it. */
    isLoading: computed(
      () => some.value && query.isPending.value && query.fetchStatus.value !== 'paused',
    ),
  };
}
