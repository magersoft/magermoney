<script setup lang="ts">
/** One Spend: from which Account, how much, and what it took from the Budget where that is another sum. */
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import type { ListedSpend } from '../application/queued-purchases';
import { TransactionRow, amountsHidden } from '@magermoney/ui';
import type { AmountLocale } from '@magermoney/ui';
import { useCurrencyRegistry } from '@/modules/currencies';
import { formatMoney } from '@/shared/money/format';
import { formatDay, type DateLocale } from '@/shared/dates/format';
import AmountText from '@/shared/money/AmountText.vue';
import { useSpendWords } from '@/shared/words/spend-words';

const { spend, budgetCode = undefined } = defineProps<{
  spend: ListedSpend;
  accountName: string;
  /** The currency of its Budget; none for one without. */
  budgetCode?: string | undefined;
}>();
const { t, locale } = useSpendWords();
const registry = useCurrencyRegistry();
const uiLocale = computed(() => locale.value as AmountLocale & DateLocale);
const scaleOf = (code: string) =>
  registry.value
    .get(code)
    .map((c) => c.scale)
    .unwrapOr(2);
/** A note is somebody's own text and may have an amount in it. */
const about = computed(() =>
  [
    spend.pending && t('spends.waiting'),
    spend.way === 'balance' && t('spends.page.fromBalance'),
    !amountsHidden() && spend.note,
  ]
    .filter(Boolean)
    .join(' · '),
);
const fromBudget = computed(() =>
  budgetCode && budgetCode !== spend.currency && spend.budgetAmount !== null
    ? t('spends.page.fromBudget', {
        amount: formatMoney(spend.budgetAmount, budgetCode, uiLocale.value, {
          scale: scaleOf(budgetCode),
        }),
      })
    : null,
);
</script>

<template>
  <TransactionRow
    v-bind="spend.pending ? {} : { as: RouterLink, href: `/plan/spends/${spend.id}/edit` }"
    :title="accountName"
    :category="about"
    :amount="spend.amount"
    variant="out"
    :code="spend.currency"
    :scale="scaleOf(spend.currency)"
    :locale="uiLocale"
    :data-testid="spend.pending ? 'spend-waiting' : `spend-row-${spend.id}`"
  >
    <template #date>
      {{ formatDay(spend.spentOn, uiLocale) }}
    </template>
    <template v-if="fromBudget" #secondary>
      <span class="text-end text-xs text-muted-foreground"
        ><AmountText :text="fromBudget" :code="budgetCode!"
      /></span>
    </template>
  </TransactionRow>
</template>
