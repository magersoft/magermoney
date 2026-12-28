<script setup lang="ts">
/**
 * The months of the year side by side, for a window wide enough to compare
 * them (X-6, C-8): a real table, so a screen reader says the column with each
 * figure. It adds what the list has no room for: what the rates did, what came
 * in and went out, and how much there was in the end.
 *
 * What came in and out takes the receipts of every window, which nothing else
 * on Итоги needs. They are asked for here and arrive when they arrive; without
 * them the rest of the table stands and says what is missing.
 */
import { computed, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';
import { ChevronRightIcon } from '@lucide/vue';
import { monthKey, type Money } from '@magermoney/domain';
import { AmountLockup, type AmountVariant } from '@magermoney/ui';
import { useMonthResults } from '@/modules/snapshots';
import { useOnline } from '@/shared/api/online';
import type { MonthRow } from '../application/results-view';
import type { SavedScale } from '../application/saved-scale';
import MonthName from './MonthName.vue';
import OutflowsAmount from './OutflowsAmount.vue';
import SavedBar from './SavedBar.vue';
import { lockup } from './lockup';

const { rows } = defineProps<{
  rows: readonly MonthRow[];
  scale: SavedScale;
  title: string;
  /** What the year is called, and its column with it. */
  named: 'saved' | 'changed';
}>();
const emit = defineEmits<{
  /** When the oldest of the answers the table stands on came: the receipts have an age of their own. */
  savedAt: [at: number | null];
}>();
const { t, locale } = useI18n();
const online = useOnline();
const { results, isReady, isLoading, savedAt } = useMonthResults();
watch(savedAt, (at) => emit('savedAt', at), { immediate: true });
const flows = computed(() => new Map(results.value.map((r) => [monthKey(r.month), r])));

const lines = computed(() =>
  rows.map((row) => {
    const key = monthKey(row.month);
    const whole = flows.value.get(key);
    const cells: {
      id: string;
      amount: Money | null;
      variant?: AmountVariant;
      coming?: boolean;
    }[] = [
      { id: 'rates', amount: row.revaluation, variant: 'change' },
      { id: 'inflows', amount: whole?.inflows ?? null, variant: 'in', coming: isLoading.value },
      { id: 'outflows', amount: whole?.outflows ?? null, coming: isLoading.value },
      { id: 'capital', amount: row.capital },
    ];
    return { key, row, cells };
  }),
);
const HEAD =
  'px-[min(0.75rem,1.1cqi)] py-2 text-[length:min(var(--text-xs),1.4cqi)] font-medium text-muted-foreground';
</script>

<template>
  <div class="flex flex-col gap-2">
    <!-- In enlarged text the figures get smaller with the room there is, as every long amount does. -->
    <div class="@container relative overflow-x-auto rounded-xl bg-surface p-2 shadow-card">
      <table
        class="w-full border-collapse text-[length:min(var(--text-sm),1.6cqi)]"
        :aria-label="title"
        data-testid="results-table"
      >
        <thead>
          <tr>
            <th scope="col" :class="HEAD" class="w-[min(14rem,20cqi)] text-start">
              {{ t('results.table.month') }}
            </th>
            <th scope="col" colspan="2" :class="HEAD" class="text-end">
              {{ t(named === 'changed' ? 'close.result.savedWithRates' : 'close.result.saved') }}
            </th>
            <th scope="col" :class="HEAD" class="text-end">
              {{ t('close.result.revaluation') }}
            </th>
            <th scope="col" :class="HEAD" class="text-end">
              {{ t('close.result.inflows') }}
            </th>
            <th scope="col" :class="HEAD" class="text-end">
              {{ t('close.result.outflows') }}
            </th>
            <th scope="col" :class="HEAD" class="text-end">
              {{ t('results.table.capital') }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="{ key, row, cells } in lines" :key="key" data-testid="results-table-row">
            <th scope="row" class="p-0 text-start font-normal">
              <RouterLink
                :to="{ name: 'month-result', params: { month: key } }"
                class="flex min-h-12 items-center gap-1 rounded-lg px-3 py-1.5 outline-offset-[-2px] transition-colors duration-fast hover:bg-surface-sunken/60 focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transition-none"
                data-testid="results-month"
              >
                <MonthName :row="row" />
                <ChevronRightIcon
                  aria-hidden="true"
                  class="ms-auto size-4 shrink-0 text-muted-foreground"
                />
              </RouterLink>
            </th>
            <td class="w-[min(11rem,14cqi)] px-3">
              <SavedBar
                v-if="row.saved"
                :scale="scale"
                :saved="row.saved"
                :hatched="row.includesRevaluation"
              />
            </td>
            <td class="px-[min(0.75rem,1.1cqi)] text-end" data-testid="results-table-saved">
              <AmountLockup v-if="row.saved" v-bind="lockup(row.saved, locale)" variant="change" />
              <span v-else class="text-xs text-muted-foreground">{{
                t(`results.list.${row.state}`)
              }}</span>
            </td>
            <td
              v-for="cell in cells"
              :key="cell.id"
              class="px-[min(0.75rem,1.1cqi)] text-end"
              :data-testid="`results-table-${cell.id}`"
            >
              <OutflowsAmount
                v-if="cell.amount && cell.id === 'outflows'"
                :amount="cell.amount"
                amount-class="font-medium"
                class="ms-auto block max-w-[13em]"
              />
              <AmountLockup
                v-else-if="cell.amount"
                v-bind="lockup(cell.amount, locale)"
                :variant="cell.variant"
                class="font-medium"
              />
              <span v-else-if="cell.coming" aria-hidden="true" class="text-muted-foreground"
                >…</span
              >
              <span v-else class="text-muted-foreground"
                ><span aria-hidden="true">—</span
                ><span class="sr-only">{{ t('results.table.none') }}</span></span
              >
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p
      v-if="!isReady && !isLoading"
      class="px-2 text-xs text-muted-foreground"
      data-testid="results-table-waiting"
    >
      {{ t(online ? 'results.table.failed' : 'results.table.waiting') }}
    </p>
  </div>
</template>
