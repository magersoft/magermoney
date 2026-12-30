import { computed, type ComputedRef } from 'vue';
import { useAccounts } from '@/modules/accounts';
import { useAssets } from '@/modules/assets';
import { useIncomeSources } from '@/modules/income';

/** The names of accounts, assets and sources by id: what a reason without a fact is told with. */
export function useNames(): ComputedRef<ReadonlyMap<string, string>> {
  const { accounts } = useAccounts();
  const { assets } = useAssets();
  const { sources } = useIncomeSources();
  return computed(
    () =>
      new Map([...accounts.value, ...assets.value, ...sources.value].map((x) => [x.id, x.name])),
  );
}
