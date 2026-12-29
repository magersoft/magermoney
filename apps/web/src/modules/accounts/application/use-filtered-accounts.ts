import { computed, type ComputedRef, type Ref } from 'vue';
import { totalCapital, type Account, type Money } from '@magermoney/domain';
import { amountsHidden } from '@magermoney/ui';
import { useCurrencyRegistry } from '@/modules/currencies';
import { useDisplayCurrency, useRates } from '@/modules/rates';
import {
  filterAccounts,
  filterChoices,
  type AccountFilter,
  type FilterChoices,
  type FilterableAccount,
} from '../domain/account-filter';
import type { CapitalSummary } from './use-capital-summary';
import { useAccounts } from './use-accounts';
import { todayIso } from '@/shared/dates/today';

/**
 * The Accounts screen under a filter: which accounts it shows, what they add up
 * to, and what the filter sheet can offer.
 *
 * The total is summed again from what is shown rather than taken from the
 * summary, because a figure over a filtered list that still counts the accounts
 * left out is the screen contradicting itself. With nothing filtered the two are
 * the same sum.
 */
export function useFilteredAccounts(
  summary: Ref<CapitalSummary | undefined>,
  filter: Ref<AccountFilter>,
): {
  /** The filter as it works right now. */
  inForce: ComputedRef<AccountFilter>;
  shown: ComputedRef<Account[]>;
  choices: ComputedRef<FilterChoices>;
  total: ComputedRef<Money | undefined>;
  unconvertible: ComputedRef<Account[]>;
} {
  const { accounts: dtos } = useAccounts();
  /*
   * Which accounts a bound leaves on the screen says which side of it they are
   * on. While amounts are hidden the bounds are out of force and out of sight,
   * and are back with the amounts.
   */
  const inForce = computed<AccountFilter>(() =>
    amountsHidden() ? { ...filter.value, min: '', max: '' } : filter.value,
  );
  const rates = useRates();
  const registry = useCurrencyRegistry();
  const { current } = useDisplayCurrency();

  /*
   * Flat, in the summary's order: a filter asks about accounts, and the list
   * gathers what is left by provider again (`account-list.ts`).
   */
  const filterable = computed<FilterableAccount[]>(() => {
    const expires = new Map(dtos.value.map((d) => [d.id, d.cardExpires]));
    return (summary.value?.groups ?? [])
      .flatMap((g) => g.accounts)
      .map((a) => ({ ...a, expires: expires.get(a.id) ?? null }));
  });

  const display = computed(() => registry.value.get(current.value).unwrapOr(undefined));

  const shown = computed<Account[]>(() => {
    const table = rates.table.value;
    if (!table || !display.value) return filterable.value;
    return filterAccounts(filterable.value, inForce.value, {
      table,
      display: display.value,
      today: todayIso(),
    });
  });

  const sum = computed(() => {
    const table = rates.table.value;
    if (!table || !display.value || !summary.value) return undefined;
    return totalCapital(shown.value, table, display.value);
  });

  return {
    inForce,
    shown,
    choices: computed(() => filterChoices(filterable.value)),
    total: computed(() => sum.value?.total),
    unconvertible: computed(() => sum.value?.unconvertible ?? []),
  };
}
