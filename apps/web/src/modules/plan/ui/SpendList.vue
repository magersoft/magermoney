<script setup lang="ts">
/** The Spends of a Budget, or of none, by their days: the ones of the period, then the older. */
import { computed, ref } from 'vue';
import type { ListedSpend } from '../application/queued-purchases';
import { isInBudgetPeriod, type BudgetPeriod } from '@magermoney/domain';
import { Button } from '@magermoney/ui';
import { useAccounts } from '@/modules/accounts';
import DayRail from '@/shared/dates/DayRail.vue';
import { byDay } from '@/shared/dates/by-day';
import SpendRow from './SpendRow.vue';
import { useSpendWords } from '@/shared/words/spend-words';

const {
  spends,
  period,
  budgetCode = undefined,
} = defineProps<{
  /** The newest first, as the server gives them. */
  spends: readonly ListedSpend[];
  period: BudgetPeriod;
  budgetCode?: string | undefined;
}>();
const { t } = useSpendWords();
const { accounts } = useAccounts();
const nameOf = (id: string) => accounts.value.find((a) => a.id === id)?.name ?? '…';

/** A Budget may be years old. */
const STEP = 50;
const shown = ref(STEP);
const parts = computed(() => {
  const now = spends.filter((s) => isInBudgetPeriod(s, period));
  const past = spends.filter((s) => !now.includes(s));
  return {
    more: Math.min(STEP, past.length - shown.value),
    groups: [
      { key: 'now', days: byDay(now, (s) => s.spentOn) },
      { key: 'past', days: byDay(past.slice(0, shown.value), (s) => s.spentOn) },
    ].filter((group) => group.days.size > 0),
  };
});
</script>

<template>
  <p v-if="spends.length === 0" class="text-sm text-muted-foreground" data-testid="spends-none">
    {{ t('spends.page.none') }}
  </p>
  <div v-else class="flex flex-col gap-6">
    <section
      v-for="{ key, days } in parts.groups"
      :key="key"
      :aria-labelledby="`spends-${key}`"
      :data-testid="`spends-${key}`"
    >
      <h2 :id="`spends-${key}`" class="px-2 text-sm font-medium text-muted-foreground">
        {{ t(`spends.page.${key}`) }}
      </h2>
      <ul class="mt-2 flex flex-col gap-1 rounded-xl bg-surface p-2 shadow-card">
        <DayRail v-for="[day, rows] in days" :key="day" :day="day" show-year>
          <li v-for="s in rows" :key="s.id">
            <SpendRow :spend="s" :account-name="nameOf(s.accountId)" :budget-code="budgetCode" />
          </li>
        </DayRail>
      </ul>
    </section>
    <Button
      v-if="parts.more > 0"
      variant="outline"
      class="h-auto min-h-11 self-start whitespace-normal"
      data-testid="spends-more"
      @click="shown += STEP"
    >
      {{ t('spends.page.more', { n: parts.more }, parts.more) }}
    </Button>
  </div>
</template>
