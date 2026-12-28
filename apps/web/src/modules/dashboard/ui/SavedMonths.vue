<script setup lang="ts">
/**
 * What the last months put aside: a bar a month from one zero, and the amount
 * of the one that is chosen. Hidden, every bar is the same grey one and nothing
 * says which way a month went. The years and the capital are in Итоги, a line
 * below.
 */
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';
import { Motion } from 'motion-v';
import { ChartColumnIncreasingIcon, ChevronRightIcon } from '@lucide/vue';
import { HeroAmount, amountsHidden, columnRise, type AmountLocale } from '@magermoney/ui';
import { firstDayOf } from '@magermoney/domain';
import {
  formatMonthIn,
  formatMonthName,
  formatMonthShort,
  type DateLocale,
} from '@/shared/dates/format';
import type { DashboardModel } from '../application/build-dashboard';

const { months, hasMonths } = defineProps<{
  months: DashboardModel['saved'];
  /** Some month is closed, if only without a Saved of its own. */
  hasMonths: boolean;
}>();
const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);
const dateLocale = computed(() => locale.value as DateLocale);

/** Of the bars, px. */
const HEIGHT = 96;
const picked = ref<number | null>(null);
const at = computed(() => Math.min(picked.value ?? Infinity, months.length - 1));
const chosen = computed(() => months[at.value]);

/* Floats from here on, for drawing only (ADR 0001). */
const values = computed(() => months.map((m) => m.saved.amount.toNumber()));
const zero = computed(() => {
  if (amountsHidden()) return 0;
  const depth = -Math.min(0, ...values.value);
  const whole = Math.max(0, ...values.value) + depth;
  return whole ? (depth / whole) * HEIGHT : 0;
});
const bars = computed(() => {
  const hidden = amountsHidden();
  const whole = Math.max(0, ...values.value) - Math.min(0, ...values.value) || 1;
  return months.map((m, i) => {
    const value = values.value[i]!;
    const height = hidden ? HEIGHT * 0.45 : Math.max(2, (Math.abs(value) / whole) * HEIGHT);
    const below = !hidden && value < 0;
    return {
      key: `${m.month.year}-${m.month.month}`,
      name: formatMonthShort(firstDayOf(m.month), dateLocale.value),
      height,
      bottom: below ? zero.value - height : zero.value,
      tone: hidden ? 'bg-line' : below ? 'bg-negative' : 'bg-positive',
      below,
    };
  });
});
const words = (i: number) => {
  const m = months[i]!;
  const day = firstDayOf(m.month);
  if (m.withRates)
    return t('dashboard.saved.changed', { month: formatMonthName(day, dateLocale.value) });
  const taken = !amountsHidden() && m.saved.isNegative();
  return t(`dashboard.saved.${taken ? 'taken' : 'title'}`, {
    month: formatMonthIn(day, dateLocale.value),
  });
};
</script>

<template>
  <section
    class="@container/saved flex min-w-0 flex-col rounded-2xl bg-surface px-4 shadow-card"
    data-testid="dash-saved"
  >
    <template v-if="chosen">
      <!-- One line or two by the width alone, never by the length of the amount: hidden, nothing moves. -->
      <div
        class="flex items-baseline justify-between gap-x-3 pt-4 @max-[20rem]/saved:flex-col"
        aria-live="polite"
      >
        <h2 class="min-w-0 text-base font-medium">
          {{ words(at) }}
        </h2>
        <HeroAmount
          inline
          variant="change"
          class="max-w-[60%] shrink-0 [--hero-size:1.125rem] @max-[20rem]/saved:max-w-full"
          data-testid="dash-saved-amount"
          :amount="chosen.saved.round().toString()"
          :code="chosen.saved.currency.code"
          :scale="chosen.saved.currency.scale"
          :locale="amountLocale"
        />
      </div>
      <p v-if="chosen.incomplete" class="text-sm text-muted-foreground">
        {{ t('dashboard.saved.incomplete') }}
      </p>
      <div
        role="group"
        :aria-label="t('dashboard.saved.label')"
        class="saved-bars mt-3"
        :style="{ '--count': bars.length }"
      >
        <button
          v-for="(b, i) in bars"
          :key="b.key"
          type="button"
          class="relative flex min-w-0 flex-col items-stretch rounded-lg text-center text-xs outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
          :class="i === at ? 'font-medium text-ink' : 'text-muted-foreground'"
          :aria-pressed="i === at"
          :aria-label="words(i)"
          @click="picked = i"
        >
          <span aria-hidden="true" class="relative block" :style="{ height: `${HEIGHT}px` }">
            <Motion
              v-bind="columnRise(i)"
              class="absolute inset-x-0 rounded-md"
              :class="[b.tone, b.below ? 'origin-top' : 'origin-bottom']"
              :style="{ height: `${b.height}px`, bottom: `${b.bottom}px` }"
            >
              <!-- Not chosen: the same colour, let down by the card over it. -->
              <span v-if="i !== at" class="absolute inset-0 rounded-md bg-surface/50" />
            </Motion>
          </span>
          <span aria-hidden="true" class="truncate pt-2">{{ b.name }}</span>
        </button>
        <span
          aria-hidden="true"
          class="pointer-events-none absolute inset-x-0 border-t border-muted-foreground"
          :style="{ top: `${HEIGHT - zero}px` }"
        />
      </div>
    </template>
    <RouterLink
      v-if="hasMonths"
      :to="{ name: 'savings', query: { tab: 'results' } }"
      class="-mx-4 flex min-h-[3.25rem] items-center gap-3 px-4 py-2 text-sm font-medium text-accent-foreground outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-ring"
      :class="chosen && 'mt-3 border-t border-line'"
      data-testid="dash-results"
    >
      <ChartColumnIncreasingIcon aria-hidden="true" class="size-5 shrink-0" />
      <span class="min-w-0 flex-1">{{ t('dashboard.saved.results') }}</span>
      <ChevronRightIcon aria-hidden="true" class="size-4 shrink-0" />
    </RouterLink>
    <p
      v-else
      class="@container/later flex min-h-[3.25rem] items-center gap-3 py-3 text-sm text-muted-foreground"
      data-testid="dash-saved-none"
    >
      <ChartColumnIncreasingIcon
        aria-hidden="true"
        class="size-5 shrink-0 @max-[7rem]/later:hidden"
      />
      <span class="min-w-0 hyphens-auto wrap-anywhere">{{ t('dashboard.saved.none') }}</span>
    </p>
  </section>
</template>

<style scoped>
.saved-bars {
  position: relative;
  display: grid;
  grid-template-columns: repeat(var(--count), minmax(0, 96px));
  gap: 8px;
}
</style>
