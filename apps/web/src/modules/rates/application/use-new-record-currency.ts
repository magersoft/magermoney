import { computed, ref, watch } from 'vue';
import { useCurrencies } from '@/modules/currencies';
import { useDisplayCurrency } from './use-display-currency';

/**
 * The currency a new record opens in: the one the screens already report in, or
 * the first of the list if that one is not connected. The currency list and the
 * profile behind the display currency arrive in either order, so the default
 * keeps following them until the person picks — and never after, even if what
 * they picked was the default.
 *
 * A record being edited has its own currency and is left alone (`isNew`).
 * Returns what the field calls when the person picks.
 */
export function useNewRecordCurrency(isNew: () => boolean, put: (code: string) => void) {
  const currencies = useCurrencies();
  const { current } = useDisplayCurrency();
  const picked = ref(false);
  const suggested = computed(() => {
    const codes = currencies.value.map((c) => c.code);
    return codes.includes(current.value) ? current.value : (codes[0] ?? '');
  });
  watch(
    suggested,
    (code) => {
      if (code !== '' && !picked.value && isNew()) put(code);
    },
    { immediate: true },
  );
  return () => {
    picked.value = true;
  };
}
