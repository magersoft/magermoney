<script setup lang="ts">
/** How much may go in a month, by category. A budget is a limit and nothing more (ADR 0019). */
import { computed } from 'vue';
import { BUDGETS_KEY, useBudgets } from '@/modules/budgets';
import EntriesStep, { type Entry } from './EntriesStep.vue';

const { budgets } = useBudgets();
const entries = computed<Entry[]>(() =>
  budgets.value.map((b) => ({
    id: b.id,
    name: b.name,
    amount: b.monthlyLimit,
  })),
);
const iconOf = (id: string) => budgets.value.find((b) => b.id === id)?.icon;
</script>

<template>
  <EntriesStep step="budget" :entries="entries" :query-key="BUDGETS_KEY">
    <template #mark="{ id }">
      <span
        v-if="iconOf(id)"
        aria-hidden="true"
        class="grid size-10 shrink-0 place-items-center rounded-full bg-surface-sunken"
        >{{ iconOf(id) }}</span
      >
    </template>
  </EntriesStep>
</template>
