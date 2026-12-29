<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { monthOf } from '@magermoney/domain';
import { AmountLockup, amountsHidden, Skeleton } from '@magermoney/ui';
import { useIncomeSources, useInflows, INCOME_SOURCES_KEY, inflowsKey } from '@/modules/income';
import { useCurrencyRegistry } from '@/modules/currencies';
import { useDisplayCurrency, useRateHistory, rateHistoryKey } from '@/modules/rates';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { yearIncome } from '../application/year-income';
import { lockup } from './lockup';

const props = defineProps<{ year: number | null }>();
const { t, locale } = useI18n();
const sources = useIncomeSources();

const { inflows, isLoaded } = useInflows({});
const years = computed(() =>
  [...new Set(inflows.value.map((f) => monthOf(f.receivedOn).year))].sort((a, b) => b - a),
);
const chosen = ref<number | null>(null);
watch(
  () => props.year,
  () => {
    chosen.value = null;
  },
);
const year = computed(
  () =>
    [chosen.value, props.year].find((y) => y !== null && years.value.includes(y)) ?? years.value[0],
);
const receipts = computed(() =>
  inflows.value.filter((f) => monthOf(f.receivedOn).year === year.value),
);
/* The API orders newest first. An optimistic receipt may be anywhere in the list. */
const days = computed(() => receipts.value.map((f) => f.receivedOn).sort());
const from = computed(() => days.value[0] ?? null);
const to = computed(() => days.value.at(-1) ?? '');
const { history } = useRateHistory(from, to);
const registry = useCurrencyRegistry();
const { current } = useDisplayCurrency();
const { state, retry, retrying } = useReadRegion({
  keys: () => [
    INCOME_SOURCES_KEY,
    inflowsKey({}),
    ...(from.value ? [rateHistoryKey(from.value, to.value)] : []),
  ],
});
const lines = computed(() => {
  const display = registry.value.get(current.value);
  if (!isLoaded.value || !history.value || display.isErr()) return [];
  const { mine, rows, together } = yearIncome(
    sources.sources.value,
    receipts.value,
    history.value,
    display.value,
    amountsHidden(),
  );
  return [
    { id: 'own', name: t('results.income.own'), amount: mine },
    ...rows,
    ...(rows.length
      ? [{ id: 'combined', name: t('results.income.together'), amount: together }]
      : []),
  ];
});
</script>

<template>
  <ReadProblem
    v-if="hasReadProblem(state)"
    :state="state"
    :title="t('results.income.problem')"
    :pending="retrying"
    @retry="retry"
  />
  <section
    v-else-if="year"
    data-testid="year-income"
    aria-labelledby="annual-income"
    class="flex min-w-0 flex-col gap-2 border-t border-line pt-4"
  >
    <div class="flex flex-wrap items-center justify-between gap-x-3">
      <h2 id="annual-income" class="text-base font-medium">
        {{ t('results.income.title') }}
      </h2>
      <select
        v-if="years.length > 1"
        :value="year"
        aria-labelledby="annual-income"
        class="min-h-11 rounded-lg bg-surface px-3 font-medium tabular-nums"
        @change="chosen = Number(($event.target as HTMLSelectElement).value)"
      >
        <option v-for="y in years" :key="y" :value="y">
          {{ y }}
        </option>
      </select>
      <span v-else>{{ year }}</span>
    </div>
    <dl v-if="lines.length" class="flex flex-col gap-2">
      <div
        v-for="line in lines"
        :key="line.id"
        class="flex flex-wrap items-baseline justify-between gap-x-3"
        :class="line.id === 'own' ? 'text-lg font-medium' : 'text-sm text-muted-foreground'"
      >
        <dt class="min-w-0 wrap-anywhere">
          {{ line.name }}
        </dt>
        <dd class="min-w-0">
          <AmountLockup
            v-if="line.amount"
            wrap
            v-bind="lockup(line.amount, locale)"
            variant="in"
          /><span v-else class="text-sm">{{ t('results.income.missing') }}</span>
        </dd>
      </div>
    </dl>
    <Skeleton v-else class="h-20" />
  </section>
</template>
