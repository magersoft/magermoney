<script setup lang="ts">
/**
 * Every month there is, newest first, a card per year with the year's Saved
 * beside its name (spec §6, "Итоги"). This is the sheet's own history read
 * back: the month, what was put aside, and the comment that explains it.
 *
 * A month from the sheet looks like any other and carries a small «из
 * таблицы» mark. A month without a Saved says why in place of the figure: the
 * first month is where counting starts, and a month the display currency
 * cannot show says so rather than showing a zero. The year's sum counts the
 * months it can and says how many it could not. A Saved that leaves out an
 * account with no frozen rate is marked, in its row and in its year: the
 * figure is a part, not the whole.
 *
 * The row is the target and leads to the month's own screen.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';
import { Motion } from 'motion-v';
import { ChevronRightIcon } from '@lucide/vue';
import { firstDayOf, monthKey, type Money } from '@magermoney/domain';
import {
  AmountLockup,
  RowGroup,
  amountsHidden,
  listStagger,
  type AmountLocale,
} from '@magermoney/ui';
import { formatMonthNameStart, type DateLocale } from '@/shared/dates/format';
import type { YearGroup } from '../application/results-view';

defineProps<{ groups: readonly YearGroup[] }>();

const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);
const dateLocale = computed(() => locale.value as DateLocale);
const lockup = (m: Money) => ({
  amount: m.amount.toFixed(),
  code: m.currency.code,
  scale: m.currency.scale,
  locale: amountLocale.value,
});
</script>

<template>
  <!-- Each year is its own section under the segment's heading, beside the summary's. -->
  <div class="flex flex-col gap-5">
    <section
      v-for="group in groups"
      :key="group.year"
      class="flex flex-col gap-2"
      data-testid="results-year-group"
      :aria-labelledby="`results-year-${group.year}`"
    >
      <div class="flex items-baseline justify-between gap-3 px-2">
        <h3 :id="`results-year-${group.year}`" class="text-sm font-medium text-muted-foreground">
          {{ group.year }}
        </h3>
        <span class="flex shrink-0 items-baseline gap-2">
          <span
            v-if="group.unpriced"
            class="text-xs text-warning"
            data-testid="results-year-unpriced"
            >{{ t('results.list.unpricedYear') }}</span
          >
          <span
            v-if="group.partial > 0"
            class="text-xs text-muted-foreground"
            data-testid="results-year-partial"
            >{{ t('results.list.partial', { n: group.partial }) }}</span
          >
          <AmountLockup
            v-if="group.total"
            v-bind="lockup(group.total)"
            variant="change"
            class="text-sm"
            data-testid="results-year-total"
          />
        </span>
      </div>

      <RowGroup :aria-label="t('results.list.months', { year: group.year })">
        <Motion
          v-for="(row, i) in group.months"
          :key="monthKey(row.result.month)"
          as="li"
          v-bind="listStagger(i)"
          class="min-w-0"
        >
          <RouterLink
            :to="{ name: 'month-result', params: { month: monthKey(row.result.month) } }"
            class="flex min-h-14 w-full items-center gap-3 rounded-lg px-2 py-2 text-ink outline-offset-[-2px] transition-colors duration-fast ease-out-quart hover:bg-surface-sunken/60 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-solid motion-reduce:transition-none"
            data-testid="results-month"
          >
            <span class="flex min-w-0 flex-1 flex-col gap-0.5">
              <!-- At 320 px the sheet's mark moves under the month rather than cutting it short. -->
              <span class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <span
                  class="text-sm font-medium whitespace-nowrap"
                  data-testid="results-month-name"
                  >{{ formatMonthNameStart(firstDayOf(row.result.month), dateLocale) }}</span
                >
                <span
                  v-if="row.result.kind === 'legacy'"
                  class="shrink-0 rounded-full border border-line px-2 py-px font-mono text-2xs tracking-[0.08em] text-muted-foreground uppercase"
                  data-testid="results-month-sheet"
                  >{{ t('results.list.sheet') }}</span
                >
              </span>
              <span
                v-if="row.result.comment && !amountsHidden()"
                class="line-clamp-2 text-xs text-muted-foreground"
                >{{ row.result.comment }}</span
              >
              <span
                v-if="row.result.saved && row.result.unconvertible.accounts.length > 0"
                class="text-xs text-warning"
                data-testid="results-month-unpriced"
                >{{ t('results.list.unpricedMonth') }}</span
              >
            </span>

            <span class="shrink-0">
              <AmountLockup
                v-if="row.result.saved"
                v-bind="lockup(row.result.saved)"
                variant="change"
                class="text-sm"
              />
              <span v-else class="text-xs text-muted-foreground">{{
                row.start ? t('results.list.start') : t('results.list.notConvertible')
              }}</span>
            </span>

            <ChevronRightIcon aria-hidden="true" class="size-5 shrink-0 text-muted-foreground" />
          </RouterLink>
        </Motion>
      </RowGroup>
    </section>
  </div>
</template>
