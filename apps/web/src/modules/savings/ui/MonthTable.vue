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
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';
import { ChevronRightIcon } from '@lucide/vue';
import { monthKey, type Money } from '@magermoney/domain';
import { AmountLockup } from '@magermoney/ui';
import { useMonthResults } from '@/modules/snapshots';
import { useOnline } from '@/shared/api/online';
import type { MonthRow } from '../application/results-view';
import type { SavedScale } from '../application/saved-scale';
import MonthName from './MonthName.vue';
import SavedBar from './SavedBar.vue';
import { lockup } from './lockup';

const { rows } = defineProps<{
  rows: readonly MonthRow[];
  scale: SavedScale;
  title: string;
  /** Some month of the year has the rate moves inside, so the column is a change. */
  withRates: boolean;
}>();
const { t, locale } = useI18n();
const online = useOnline();
const { results, isReady, isLoading } = useMonthResults();
const flows = computed(() => new Map(results.value.map((r) => [monthKey(r.month), r])));

const lines = computed(() =>
  rows.map((row) => {
    const key = monthKey(row.month);
    const whole = flows.value.get(key);
    const cells: { id: string; amount: Money | null; change?: boolean; coming?: boolean }[] = [
      { id: 'rates', amount: row.revaluation, change: true },
      { id: 'inflows', amount: whole?.inflows ?? null, coming: isLoading.value },
      { id: 'outflows', amount: whole?.outflows ?? null, coming: isLoading.value },
      { id: 'capital', amount: row.capital },
    ];
    return { key, row, cells };
  }),
);
const HEAD = 'px-3 py-2 text-xs font-medium text-muted-foreground';
</script>

<template>
  <div class="flex flex-col gap-2">
    <div class="rounded-xl bg-surface p-2 shadow-card">
      <table class="w-full border-collapse text-sm" :aria-label="title" data-testid="results-table">
        <thead>
          <tr>
            <th scope="col" :class="HEAD" class="w-56 text-start">
              {{ t('results.table.month') }}
            </th>
            <th scope="col" colspan="2" :class="HEAD" class="text-end">
              {{ t(withRates ? 'results.table.changed' : 'close.result.saved') }}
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
            <td class="w-44 px-3">
              <SavedBar
                v-if="row.saved"
                :scale="scale"
                :saved="row.saved"
                :hatched="row.includesRevaluation"
              />
            </td>
            <td class="px-3 text-end" data-testid="results-table-saved">
              <AmountLockup v-if="row.saved" v-bind="lockup(row.saved, locale)" variant="change" />
              <span v-else class="text-xs text-muted-foreground">{{
                t(`results.list.${row.state}`)
              }}</span>
            </td>
            <td
              v-for="cell in cells"
              :key="cell.id"
              class="px-3 text-end"
              :data-testid="`results-table-${cell.id}`"
            >
              <AmountLockup
                v-if="cell.amount"
                v-bind="lockup(cell.amount, locale)"
                :variant="cell.change ? 'change' : 'balance'"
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
