import { computed, toValue, type ComputedRef, type MaybeRefOrGetter } from 'vue';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import type { SpendDto } from '@magermoney/contracts';
import { ACCOUNTS_KEY, useAccounts } from '@/modules/accounts';
import { isLateAt } from '@/shared/api/connection';
import { useApi } from '@/shared/api/use-api';
import { spendsApi } from '../infrastructure/spends-api';
import {
  latestSpends,
  listedSpend,
  spendKey,
  spendsUnderKey,
  useListsVersion,
} from './spend-lists';

/** Whether the server may have any: an answer of the accounts that does not say may hide some. */
function useSome() {
  const { accounts, isLoaded, isLoading } = useAccounts();
  return {
    /** Until the accounts are here, nobody knows whether there are any. */
    isLoaded,
    isLoading,
    some: computed(() => accounts.value.some((a) => a.hasSpends !== false)),
    sure: computed(() => accounts.value.some((a) => a.hasSpends)),
  };
}

/**
 * Every Spend of one Budget, or of none (`NO_BUDGET`), whatever its day is. Undefined
 * until the list is here; without a Spend on any Account it is empty, and not asked for.
 *
 * What a later list of the last weeks has is taken from there (`latestSpends`), and what is
 * older from its own: the page of a Budget tells the same as the tab it was opened from.
 */
export function useSpendsUnder(
  budgetId: MaybeRefOrGetter<string>,
  /** Whether anybody needs it now. */
  needed: () => boolean = () => true,
): {
  spends: ComputedRef<SpendDto[] | undefined>;
  /** It is on its way, and the server has not been silent for too long. */
  isLoading: ComputedRef<boolean>;
  /** What a region of the screen waits for. */
  keys: () => readonly (readonly unknown[])[];
} {
  const api = spendsApi(useApi());
  const client = useQueryClient();
  const { some, sure, isLoaded, isLoading } = useSome();
  const version = useListsVersion(client);
  const key = () => spendsUnderKey(toValue(budgetId));
  const query = useQuery(
    computed(() => {
      const id = toValue(budgetId);
      return {
        queryKey: spendsUnderKey(id),
        queryFn: () => api.all({ budgetId: id }, sure.value),
        enabled: some.value && needed(),
      };
    }),
  );
  return {
    spends: computed(() => {
      if (!isLoaded.value) return undefined;
      if (!some.value) return [];
      void version.value;
      return query.data.value && latestSpends(client, { budgetId: toValue(budgetId) });
    }),
    isLoading: computed(
      () =>
        (isLoading.value && !isLateAt(client, ACCOUNTS_KEY)) ||
        (some.value &&
          needed() &&
          query.isPending.value &&
          query.fetchStatus.value !== 'paused' &&
          !isLateAt(client, key())),
    ),
    keys: () => [ACCOUNTS_KEY, ...(some.value && needed() ? [key()] : [])],
  };
}

/** One Spend by its id: from a list that has it, and from the server. Null when there is none. */
export function useSpend(id: string): ComputedRef<SpendDto | null | undefined> {
  const api = spendsApi(useApi());
  const listed = listedSpend(useQueryClient(), id);
  const query = useQuery({
    queryKey: spendKey(id),
    queryFn: () => api.one(id),
    ...(listed && { initialData: listed.found, initialDataUpdatedAt: listed.at }),
  });
  return computed(() => query.data.value);
}
