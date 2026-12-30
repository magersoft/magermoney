<script setup lang="ts">
/**
 * What the plan leaves, on every ledger of the Plan: the one answer that takes
 * all three. The same figure as on Home, worked out the same way, for today.
 *
 * The plan is one month long and is never stretched to the money's own stretch,
 * which runs from one close to the next. Where that has already gone past a
 * month the block says for how long, or a plan of 30 days is read as the plan
 * of 44 (docs/design/direction.md, «План»).
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { daysBetween, type PlanItemRef } from '@magermoney/domain';
import { amountsHidden } from '@magermoney/ui';
import { BUDGETS_KEY } from '@/modules/budgets';
import { CURRENCIES_KEY } from '@/modules/currencies';
import { EXPENSES_KEY } from '@/modules/expenses';
import { INCOME_SOURCES_KEY } from '@/modules/income';
import { RateNote, ratesKey, type RateGroup } from '@/modules/rates';
import { useSnapshots } from '@/modules/snapshots';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import RemainderRule from '@/shared/money/RemainderRule.vue';
import RemainderSkeleton from '@/shared/money/RemainderSkeleton.vue';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';
import type { PlanSummary } from '../application/use-plan-summary';
import { useToday } from '@/shared/dates/today';

const { of, summary, ledgerRates } = defineProps<{
  summary: PlanSummary | undefined;
  ledgerRates: RateGroup[];
  /** The ledger it stands in, which names what it could not convert itself. */
  of: PlanItemRef['kind'];
}>();

const { t } = useI18n();
const { snapshots, isLoading: closesLoading } = useSnapshots();
const today = useToday();
const plan = computed(() => summary?.plan);
const remainingRates = computed(() =>
  summary?.notes.filter((group) => !ledgerRates.some((ledger) => ledger.date === group.date)),
);
const { state, retry, retrying } = useReadRegion({
  keys: () => [INCOME_SOURCES_KEY, EXPENSES_KEY, BUDGETS_KEY, ratesKey(), CURRENCIES_KEY],
  ready: () => plan.value !== undefined,
});
const names = computed(() =>
  (plan.value?.unconvertible ?? [])
    .filter((r) => r.kind !== of && !(of === 'expense' && r.kind === 'budget'))
    .map((r) => r.name)
    .join(', '),
);

/** Longer than any ordinary wait between two closes: the same edge a closed month has. */
const LONG = 35;
const since = computed(() => {
  const last = snapshots.value.at(-1)?.takenOn;
  const days = last ? daysBetween(last, today.value) : 0;
  /* With no income there is no remainder to say it of. Hidden, that would be told by the missing line. */
  const none = !amountsHidden() && plan.value?.netIncome.isZero();
  return days > LONG && !none ? days : null;
});
</script>

<template>
  <div data-testid="plan-remainder">
    <ReadProblem
      v-if="hasReadProblem(state)"
      :state="state"
      :title="t('plan.remainder.failed')"
      :pending="retrying"
      @retry="retry"
    />
    <template v-else-if="plan && !closesLoading">
      <RemainderRule :outgo-shown="of === 'expense'" :plan="plan" test-prefix="plan-remainder" />
      <RateNote v-for="group in remainingRates" :key="group.date" v-bind="group" />
      <p
        v-if="since !== null"
        class="mt-1 text-sm text-muted-foreground"
        data-testid="plan-remainder-long"
      >
        {{ t('plan.remainder.long', { days: t('close.result.days', { n: since }, since) }) }}
      </p>
      <p v-if="names" class="mt-1 text-xs text-muted-foreground">
        {{ t('dashboard.unconvertible', { codes: names }) }}
      </p>
    </template>
    <RemainderSkeleton
      v-else
      :captioned="of !== 'expense'"
      :rated="of === 'budget'"
      :noted="since !== null"
    />
  </div>
</template>
