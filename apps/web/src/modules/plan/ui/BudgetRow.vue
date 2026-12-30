<script setup lang="ts">
/**
 * One Budget of the month: how much of it is left on the right, the limit under the
 * name, and a bar of what is recorded. The bar is the same fact as the two amounts, so
 * nobody hears it, and more than the limit is said in a word and not by its colour alone.
 * With nothing recorded what is left is the limit, and it is said once, without a bar.
 *
 * What is heard is the row itself, in the order it is seen, with «left» said to the ear.
 *
 * Hidden, there is neither the bar nor the word: both would tell the amount, and one
 * without a Spend looks like the rest. Where the Spends are not known the row is its
 * limit and nothing more.
 */
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { ChevronRightIcon } from '@lucide/vue';
import type { Budget, BudgetSpending } from '@magermoney/domain';
import { AmountLockup, MarkDisc, amountsHidden, type AmountLocale } from '@magermoney/ui';
import { formatOwnMoney } from '@/shared/money/format';
import LimitBar from './LimitBar.vue';
import { useSpendWords } from '@/shared/words/spend-words';

const { budget, spending, waiting } = defineProps<{
  budget: Budget;
  spending: BudgetSpending | null;
  waiting?: boolean;
  /** The currency differs from the one the screen counts in. */
  showCode: boolean;
}>();
const { t, locale } = useSpendWords();
const amountLocale = computed(() => locale.value as AmountLocale);

const over = computed(() => !amountsHidden() && !!spending?.over);
/** Null where the limit alone says it all. */
const used = computed(() =>
  spending && (amountsHidden() || !spending.recorded.isZero()) ? spending : null,
);
</script>

<template>
  <RouterLink
    :to="`/plan/budgets/${budget.id}`"
    :data-over="over || undefined"
    class="flex min-h-14 w-full items-center gap-x-[12px] rounded-lg px-[8px] py-2.5 text-start outline-offset-[-2px] transition-colors duration-fast ease-out-quart hover:bg-surface-sunken/60 focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transition-none"
  >
    <!-- Without an icon it is the first letter, as goals and assets have it: the names stay in one column.
         In pixels: with twice the text it would take the room of the limit beside it. -->
    <MarkDisc
      :emoji="budget.icon"
      :name="budget.name"
      class="size-[40px] text-sm"
      data-testid="budget-icon"
    />
    <span class="flex min-w-0 flex-1 flex-col gap-2">
      <!-- The name gives first; where both do not fit, the amount goes under it. -->
      <span class="flex flex-wrap items-start gap-x-[12px]">
        <span class="flex min-w-0 flex-[1_1_5rem] flex-col">
          <span class="text-sm font-medium wrap-anywhere hyphens-auto">{{ budget.name }}</span>
          <span v-if="waiting" class="text-xs text-muted-foreground">{{
            t('spends.waiting')
          }}</span>
          <span v-if="used" class="text-xs wrap-anywhere text-muted-foreground">{{
            t('spends.of', { limit: formatOwnMoney(budget.monthlyLimit, amountLocale) })
          }}</span>
        </span>
        <span class="ms-auto flex max-w-full flex-col items-end">
          <span v-if="spending && !over" class="sr-only">{{ t('spends.rowLeft') }}</span>
          <AmountLockup
            wrap
            class="text-sm"
            :amount="(spending?.left ?? budget.monthlyLimit).toString()"
            :code="budget.monthlyLimit.currency.code"
            :scale="budget.monthlyLimit.currency.scale"
            :locale="amountLocale"
            :show-code="showCode"
          />
          <span v-if="over" class="text-xs text-negative">{{ t('spends.over') }}</span>
        </span>
      </span>
      <LimitBar v-if="used" :budget="budget" :spending="used" />
    </span>
    <ChevronRightIcon aria-hidden="true" class="size-[20px] shrink-0 text-muted-foreground" />
  </RouterLink>
</template>
