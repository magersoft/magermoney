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
import { isActiveOn, daysBetween, monthPlan, type PlanItemRef } from '@magermoney/domain';
import { Skeleton, amountsHidden } from '@magermoney/ui';
import { BUDGETS_KEY, useBudgets } from '@/modules/budgets';
import { CURRENCIES_KEY, useCurrencyRegistry } from '@/modules/currencies';
import { EXPENSES_KEY, useExpenses } from '@/modules/expenses';
import { INCOME_SOURCES_KEY, useIncomeSources } from '@/modules/income';
import { useRateCaption, ratesKey, todayIso, useDisplayCurrency, useRates } from '@/modules/rates';
import { useSnapshots } from '@/modules/snapshots';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import RemainderRule from '@/shared/money/RemainderRule.vue';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';

const { of, ledgerCaption } = defineProps<{
  ledgerCaption: string;
  /** The ledger it stands in, which names what it could not convert itself. */
  of: PlanItemRef['kind'];
}>();

const { t } = useI18n();
const sources = useIncomeSources();
const expenses = useExpenses();
const budgets = useBudgets();
const rates = useRates();
const registry = useCurrencyRegistry();
const { current } = useDisplayCurrency();
const { snapshots } = useSnapshots();
const today = todayIso();

// The other two ledgers may use older quotes than the total just above.
const rateCaption = useRateCaption(
  () => rates.rows.value,
  () => [
    ...sources.sources.value
      .filter((s) => isActiveOn(s, today))
      .map((s) => s.grossAmount.currency.code),
    ...expenses.expenses.value
      .filter((e) => isActiveOn(e, today))
      .map((e) => e.amount.currency.code),
    ...budgets.budgets.value
      .filter((b) => isActiveOn(b, today))
      .map((b) => b.monthlyLimit.currency.code),
  ],
  () => current.value,
);

const plan = computed(() => {
  const table = rates.table.value;
  const display = registry.value.get(current.value);
  if (!table || display.isErr()) return undefined;
  if (!sources.isLoaded.value || !expenses.isLoaded.value || !budgets.isLoaded.value)
    return undefined;
  return monthPlan({
    sources: sources.sources.value,
    expenses: expenses.expenses.value,
    budgets: budgets.budgets.value,
    table,
    display: display.value,
    today,
  });
});
const { state, retry, retrying } = useReadRegion({
  keys: () => [INCOME_SOURCES_KEY, EXPENSES_KEY, BUDGETS_KEY, ratesKey(), CURRENCIES_KEY],
  ready: () => plan.value !== undefined,
});
const names = computed(() =>
  (plan.value?.unconvertible ?? [])
    .filter((r) => r.kind !== of)
    .map((r) => r.name)
    .join(', '),
);

/** Longer than any ordinary wait between two closes: the same edge a closed month has. */
const LONG = 35;
const since = computed(() => {
  const last = snapshots.value.at(-1)?.takenOn;
  const days = last ? daysBetween(last, today) : 0;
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
    <template v-else-if="plan">
      <RemainderRule :plan="plan" test-prefix="plan-remainder" />
      <p
        v-if="rateCaption && rateCaption !== ledgerCaption"
        class="mt-1 text-xs text-muted-foreground"
      >
        {{ rateCaption }}
      </p>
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
    <Skeleton v-else class="h-20 w-full rounded-xl" />
  </div>
</template>
