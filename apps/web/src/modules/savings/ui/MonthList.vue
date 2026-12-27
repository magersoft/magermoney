<script setup lang="ts">
/**
 * The months of the year, newest first (spec §6, "Итоги"): the sheet's own
 * history read back. The month, what was put aside, a bar as long as that is,
 * and the comment that explains it.
 *
 * A month without a Saved says why in place of the figure: the first month is
 * where counting starts, and a month the display currency cannot show says so
 * rather than showing a zero. The row is the target and leads to the month's
 * own screen.
 */
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';
import { Motion } from 'motion-v';
import { ChevronRightIcon } from '@lucide/vue';
import { monthKey } from '@magermoney/domain';
import { HeroAmount, RowGroup, listStagger } from '@magermoney/ui';
import type { MonthRow } from '../application/results-view';
import type { SavedScale } from '../application/saved-scale';
import MonthName from './MonthName.vue';
import SavedBar from './SavedBar.vue';
import { lockup } from './lockup';

defineProps<{ rows: readonly MonthRow[]; scale: SavedScale; title: string }>();
const { t, locale } = useI18n();
</script>

<template>
  <RowGroup :aria-label="title">
    <Motion
      v-for="(row, i) in rows"
      :key="monthKey(row.month)"
      as="li"
      v-bind="listStagger(i)"
      class="min-w-0"
    >
      <RouterLink
        :to="{ name: 'month-result', params: { month: monthKey(row.month) } }"
        class="flex min-h-14 w-full items-center gap-3 rounded-lg px-2 py-2.5 text-ink outline-offset-[-2px] transition-colors duration-fast ease-out-quart hover:bg-surface-sunken/60 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-solid motion-reduce:transition-none"
        data-testid="results-month"
      >
        <span class="flex min-w-0 flex-1 flex-col gap-2">
          <!-- In enlarged text the figure goes under the name instead of past the edge. -->
          <span class="flex flex-wrap items-start justify-between gap-x-3 gap-y-0.5">
            <MonthName class="flex-1 basis-28" :row="row" />
            <HeroAmount
              v-if="row.saved"
              inline
              v-bind="lockup(row.saved, locale)"
              variant="change"
              class="ms-auto flex justify-end text-sm [--hero-size:0.875rem]"
            />
            <span v-else class="shrink-0 text-xs text-muted-foreground">{{
              t(`results.list.${row.state}`)
            }}</span>
          </span>
          <SavedBar
            v-if="row.saved"
            :scale="scale"
            :saved="row.saved"
            :hatched="row.includesRevaluation"
          />
        </span>
        <ChevronRightIcon aria-hidden="true" class="size-5 shrink-0 text-muted-foreground" />
      </RouterLink>
    </Motion>
  </RowGroup>
</template>
