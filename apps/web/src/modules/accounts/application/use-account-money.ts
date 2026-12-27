import { computed, type ComputedRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { useCurrencies } from '@/modules/currencies';
import { useDisplayCurrency } from '@/modules/rates';
import { formatMoney, type MoneyLocale } from '@/shared/money/format';
import { sharedSymbols } from '@/shared/money/shared-symbols';
import { useAccounts } from './use-accounts';

/**
 * An amount in the currency of an account, set as every screen sets it: the
 * sign before the number, and the code after it only where the sign belongs to
 * another account's currency too. Every account counts and not only the ones on
 * the screen: a code that comes and goes with a list is no rule.
 */
export function useAccountMoney(): {
  needsCode: ComputedRef<(code: string) => boolean>;
  money: (amount: string, code: string) => string;
} {
  const { locale } = useI18n();
  const { accounts } = useAccounts();
  const { current } = useDisplayCurrency();
  const currencies = useCurrencies();
  const needsCode = computed(() =>
    sharedSymbols(
      [current.value, ...accounts.value.map((a) => a.currency)],
      locale.value as MoneyLocale,
    ),
  );
  return {
    needsCode,
    money(amount, code) {
      const currency = currencies.value.find((c) => c.code === code);
      return formatMoney(amount, code, locale.value as MoneyLocale, {
        kind: currency?.kind,
        scale: currency?.scale,
        showCode: needsCode.value(code),
        order: 'label',
      });
    },
  };
}
