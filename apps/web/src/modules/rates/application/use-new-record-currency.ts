import { computed, watch } from 'vue';
import { useCurrencies } from '@/modules/currencies';
import { useProfile } from '@/modules/profile';

/**
 * The currency a new record begins in: the main one, as the Currencies screen
 * promises, or the first of the list where the main one is not on it. Not the
 * one amounts are shown in: that is turned over with one tap to look at a
 * number, and is different on every device.
 *
 * The list and the profile arrive in either order. Until both are here there is
 * nothing to suggest, and nothing is put: a guess would be saved as an answer.
 * From then on the field follows them for as long as it is not `taken`: once a
 * person has picked a currency, even the same one, or has typed an amount in
 * it, it is theirs. A field with no currency in it is never taken.
 */
export function useNewRecordCurrency({
  taken,
  put,
  among = () => true,
}: {
  taken: () => boolean;
  put: (code: string) => void;
  /** Leaves out what this record cannot be in. */
  among?: (code: string) => boolean;
}): void {
  const currencies = useCurrencies();
  const { profile } = useProfile();
  const suggested = computed(() => {
    const main = profile.value?.defaultCurrency;
    if (main === undefined) return undefined;
    const codes = currencies.value.map((c) => c.code).filter(among);
    return codes.includes(main) ? main : codes[0];
  });
  watch(
    () => (taken() ? undefined : suggested.value),
    (code) => {
      if (code !== undefined) put(code);
    },
    { immediate: true },
  );
}
