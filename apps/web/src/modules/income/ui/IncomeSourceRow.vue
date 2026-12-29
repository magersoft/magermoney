<script setup lang="ts">
/** One source: what it is on the left, what it brings per month on the right, in its own currency first. */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { formatOwnMoney, type MoneyLocale } from '@/shared/money/format';
import { netMonthly, type IncomeSource } from '@magermoney/domain';
import { Badge } from '@magermoney/ui';
import { MoneyText, useDisplayCurrency } from '@/modules/rates';
import { payDaysLabel } from '../domain/labels';

const { source } = defineProps<{ source: IncomeSource }>();
const { t, locale } = useI18n();
const { current } = useDisplayCurrency();
const net = computed(() => netMonthly(source));
const days = computed(() => payDaysLabel(source.payDays));
</script>

<template>
  <RouterLink
    :to="`/plan/income/${source.id}`"
    :data-testid="`source-row-${source.id}`"
    class="flex min-h-14 items-center gap-3 py-2 outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
  >
    <span class="min-w-0 flex-1">
      <span class="flex items-center gap-2">
        <span class="truncate text-[15px]">{{ source.name }}</span>
        <Badge v-if="source.separate" variant="secondary">{{ t('income.separate') }}</Badge>
        <Badge v-if="source.isPrimary" variant="secondary">{{ t('income.primary') }}</Badge>
      </span>
      <span class="block text-xs text-muted-foreground">
        {{ days ? t('income.payDays', { days }) : t('income.irregular') }}
      </span>
    </span>
    <span class="text-right">
      <span class="block font-mono text-[15px] tabular-nums">{{
        formatOwnMoney(net, locale as MoneyLocale)
      }}</span>
      <MoneyText
        v-if="net.currency.code !== current"
        class="text-xs text-muted-foreground"
        :amount="net.toString()"
        :currency="net.currency.code"
      />
    </span>
  </RouterLink>
</template>
