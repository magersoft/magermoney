<script setup lang="ts">
/**
 * How much of the limit is recorded. The amounts beside it say the same, so nobody hears
 * it; hidden, there is no bar, for its length would tell the amount.
 */
import { computed } from 'vue';
import type { Budget, BudgetSpending } from '@magermoney/domain';
import { amountsHidden } from '@magermoney/ui';

const { budget, spending } = defineProps<{ budget: Budget; spending: BudgetSpending }>();
/** A float, for drawing only (ADR 0001). */
const share = computed(() => {
  const limit = budget.monthlyLimit.amount;
  return limit.isZero() ? 1 : Math.min(1, spending.recorded.amount.div(limit).toNumber());
});
</script>

<template>
  <span
    v-if="!amountsHidden()"
    aria-hidden="true"
    class="block h-1.5 overflow-hidden rounded-full bg-surface-sunken"
    data-testid="budget-bar"
  >
    <span
      class="block h-full origin-left rounded-full"
      :class="spending.over ? 'bg-negative' : 'bg-primary'"
      :style="{ transform: `scaleX(${share})` }"
    />
  </span>
</template>
