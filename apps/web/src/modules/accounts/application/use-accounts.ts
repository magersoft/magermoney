import { computed, shallowRef, toValue, watch, type ComputedRef, type MaybeRefOrGetter } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import type { AccountDto } from '@magermoney/contracts';
import { useApi } from '@/shared/api/use-api';
import { accountsApi } from '../infrastructure/accounts-api';

export const ACCOUNTS_KEY = ['accounts'] as const;
export const balancesKey = (id: string) => ['accounts', id, 'balances'] as const;

/** The query behind `useAccounts`, for whoever has to know how the reading goes. */
export function useAccountsQuery() {
  const api = accountsApi(useApi());
  return useQuery({ queryKey: ACCOUNTS_KEY, queryFn: api.list });
}

/** Every account with its latest balance: one query, one cache entry, one thing to patch optimistically. */
export function useAccounts(): {
  accounts: ComputedRef<AccountDto[]>;
  isLoading: ComputedRef<boolean>;
  /** An answer is there, from the server or the saved cache. False while the request waits for the connection. */
  isLoaded: ComputedRef<boolean>;
  isError: ComputedRef<boolean>;
  refetch: () => void;
} {
  const query = useAccountsQuery();
  return {
    accounts: computed(() => query.data.value ?? []),
    isLoading: computed(() => query.isLoading.value),
    isLoaded: computed(() => query.data.value !== undefined),
    isError: computed(() => query.isError.value),
    refetch: () => void query.refetch(),
  };
}

export function useAccount(id: MaybeRefOrGetter<string>): ComputedRef<AccountDto | undefined> {
  const { accounts } = useAccounts();
  return computed(() => accounts.value.find((a) => a.id === toValue(id)));
}

/**
 * The account as it was last seen. One that was deleted on another device is
 * still what an open sheet is about, and what was typed there is not taken off
 * the screen with it: the sheet stays and says that the account is `gone`.
 */
export function useLastSeenAccount(id: MaybeRefOrGetter<string>): {
  account: ComputedRef<AccountDto | undefined>;
  gone: ComputedRef<boolean>;
} {
  const { isLoaded } = useAccounts();
  const listed = useAccount(id);
  const seen = shallowRef<AccountDto>();
  watch(listed, (now) => now && (seen.value = now), { immediate: true, flush: 'sync' });
  const last = computed(() => (seen.value?.id === toValue(id) ? seen.value : undefined));
  return {
    account: computed(() => listed.value ?? last.value),
    gone: computed(() => isLoaded.value && !listed.value && last.value !== undefined),
  };
}
