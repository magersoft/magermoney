<script setup lang="ts">
/**
 * One Budget of the month: how much of it is left on the right, the limit under the
 * name, and a bar of what is recorded. The bar is the same fact as the two amounts, so
 * nobody hears it, and more than the limit is said in a word and not by its colour alone.
 *
 * Hidden, there is neither the bar nor the word: both would tell the amount. Where the
 * Spends are not known the row is its limit and nothing more.
 */
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { ChevronRightIcon } from '@lucide/vue';
import type { Budget, BudgetSpending } from '@magermoney/domain';
import { AmountLockup, amountsHidden, type AmountLocale } from '@magermoney/ui';
import { formatOwnMoney } from '@/shared/money/format';
import { useSpendWords } from './spend-words';

const { budget, spending } = defineProps<{
  budget: Budget;
  spending: BudgetSpending | null;
  /** The currency differs from the one the screen counts in. */
  showCode: boolean;
}>();
const { t, locale } = useSpendWords();
const amountLocale = computed(() => locale.value as AmountLocale);

const over = computed(() => !amountsHidden() && !!spending?.over);
/** A float, for drawing only (ADR 0001). */
const share = computed(() => {
  if (!spending || amountsHidden()) return null;
  const limit = budget.monthlyLimit.amount;
  return limit.isZero() ? 1 : Math.min(1, spending.recorded.amount.div(limit).toNumber());
});
const money = (of: BudgetSpending['left'], spoken = false) =>
  formatOwnMoney(of, amountLocale.value, { spoken });
/** What is over the limit, without the minus: the word says it. */
const past = computed(() =>
  spending!.recorded.subtract(budget.monthlyLimit).unwrapOr(spending!.left),
);
const said = computed(() => {
  if (!spending) return undefined;
  return t(over.value ? 'spends.rowOver' : 'spends.row', {
    name: budget.name,
    left: money(over.value ? past.value : spending.left, true),
    limit: money(budget.monthlyLimit, true),
  });
});
</script>

<template>
  <RouterLink
    :to="`/plan/budgets/${budget.id}`"
    :aria-label="said"
    :data-over="over || undefined"
    class="flex min-h-14 w-full items-center gap-x-[12px] rounded-lg px-[8px] py-2.5 text-start outline-offset-[-2px] transition-colors duration-fast ease-out-quart hover:bg-surface-sunken/60 focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transition-none"
  >
    <span
      v-if="budget.icon"
      aria-hidden="true"
      class="grid size-10 shrink-0 place-items-center rounded-full bg-surface-sunken"
      data-testid="budget-icon"
      >{{ budget.icon }}</span
    >
    <span class="flex min-w-0 flex-1 flex-col gap-2">
      <!-- The name gives first; where both do not fit, the amount goes under it. -->
      <span class="flex flex-wrap items-start gap-x-[12px]">
        <span class="flex min-w-0 flex-[1_1_5rem] flex-col">
          <span class="text-sm font-medium wrap-anywhere hyphens-auto">{{ budget.name }}</span>
          <span v-if="spending" class="text-xs text-muted-foreground">{{
            t('spends.of', { limit: money(budget.monthlyLimit) })
          }}</span>
        </span>
        <span class="ms-auto flex max-w-full flex-col items-end">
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
      <span
        v-if="share !== null"
        aria-hidden="true"
        class="block h-1.5 overflow-hidden rounded-full bg-surface-sunken"
        data-testid="budget-bar"
      >
        <span
          class="block h-full origin-left rounded-full"
          :class="over ? 'bg-negative' : 'bg-primary'"
          :style="{ transform: `scaleX(${share})` }"
        />
      </span>
    </span>
    <ChevronRightIcon aria-hidden="true" class="size-[20px] shrink-0 text-muted-foreground" />
  </RouterLink>
</template>
