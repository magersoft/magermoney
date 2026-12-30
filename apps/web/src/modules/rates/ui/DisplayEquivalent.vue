<script setup lang="ts">
/** Keep the original amount. The second figure uses today's table, even on a past transfer. */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { Money } from '@magermoney/domain';
import { amountsHidden } from '@magermoney/ui';
import { useCurrencyRegistry } from '@/modules/currencies';
import { formatDayAndMonth, type DateLocale } from '@/shared/dates/format';
import { sharedSymbols } from '@/shared/money/shared-symbols';
import { formatMoney } from '@/shared/money/format';
import AmountText from '@/shared/money/AmountText.vue';
import { useDisplayCurrency } from '../application/use-display-currency';
import { useRates } from '../application/use-rates';
import { createConvertToDisplay } from '../application/convert-to-display';
import { oldestRate } from '../application/oldest-rate';

const {
  amount,
  currency,
  target = undefined,
  sent = false,
} = defineProps<{ amount: string; currency: string; target?: string; sent?: boolean }>();
const { t, locale } = useI18n();
const { current } = useDisplayCurrency();
const { table, rows } = useRates();
const inDisplay = createConvertToDisplay(table, current);
const registry = useCurrencyRegistry();
const values = computed(() => {
  if (amountsHidden() || !currency || currency === current.value || !table.value) return;
  const from = registry.value.get(currency).unwrapOr(undefined);
  const date = oldestRate(rows.value, [currency, current.value]);
  if (!from) return;
  const convert = (n: string) => inDisplay(Money.of(n, from)).unwrapOr(undefined);
  const first = convert(amount);
  const last = target === undefined ? undefined : convert(target);
  if (!date || !first || (target !== undefined && !last)) return null;
  const lang = locale.value as DateLocale;
  const showCode = sharedSymbols([currency, current.value], lang)(current.value);
  const print = (m: Money) =>
    formatMoney(m.toString(), m.currency.code, lang, { ...m.currency, showCode });
  return { first: print(first), last: last && print(last), date: formatDayAndMonth(date, lang) };
});
</script>

<template>
  <span v-if="values !== undefined" class="block text-sm wrap-anywhere tabular-nums">
    <template v-if="values">
      <i18n-t
        :keypath="
          values.last ? 'money.goalEquivalent' : sent ? 'money.sentEquivalent' : 'money.equivalent'
        "
        scope="global"
      >
        <template #amount><AmountText :text="values.first" :code="current" /></template>
        <template #target
          ><AmountText v-if="values.last" :text="values.last" :code="current"
        /></template>
      </i18n-t>
      · {{ t('rates.note.at', { date: values.date }) }}
    </template>
    <template v-else>{{ currency }} → {{ current }} · {{ t('rates.noRate') }}</template>
  </span>
</template>
