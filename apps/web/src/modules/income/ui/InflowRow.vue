<script setup lang="ts">
/** One receipt: when, how much in its own currency, and where it landed if it was credited. */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useCurrencies } from '@/modules/currencies';
import type { InflowDto } from '@magermoney/contracts';
import { TransactionRow, amountsHidden } from '@magermoney/ui';
import { MoneyText, useDisplayCurrency } from '@/modules/rates';
import { formatDay, type DateLocale } from '@/shared/dates/format';

const props = defineProps<{ inflow: InflowDto; separate?: boolean; accountName?: string }>();
const emit = defineEmits<{ select: [inflow: InflowDto] }>();
const { t, locale } = useI18n();
const { current } = useDisplayCurrency();
const currencies = useCurrencies();
const scale = computed(
  () => currencies.value.find((c) => c.code === props.inflow.currency)?.scale ?? 2,
);
const uiLocale = computed(() => locale.value as DateLocale);
</script>

<template>
  <TransactionRow
    as="button"
    type="button"
    :data-testid="`inflow-row-${inflow.id}`"
    :title="
      accountName
        ? t('income.inflow.credited', { account: accountName })
        : separate
          ? t('income.separate')
          : t('accounts.origin.inflow')
    "
    :category="(!amountsHidden() && inflow.note) || ''"
    :amount="inflow.amount"
    variant="in"
    :code="inflow.currency"
    :scale="scale"
    :locale="uiLocale"
    @click="emit('select', inflow)"
  >
    <template #date>
      {{ formatDay(inflow.receivedOn, uiLocale) }}
    </template>
    <template v-if="inflow.currency !== current" #secondary>
      <MoneyText
        wrap
        class="text-xs text-muted-foreground"
        :amount="inflow.amount"
        :currency="inflow.currency"
      />
    </template>
  </TransactionRow>
</template>
