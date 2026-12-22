<script setup lang="ts">
/**
 * The year as twelve columns, January to December (spec §6, "Итоги"): a month
 * that added to the capital rises above the zero line, one that took from it
 * hangs below. The line moves with the data — it sits where zero falls between
 * the biggest plus and the biggest minus — so a year with no minus spends the
 * whole height on the columns.
 *
 * Direction carries the sign, colour repeats it (the positive and negative
 * tones are the app's change colours, the only things allowed to be green or
 * red). A month whose Saved has the rate moves inside is hatched instead of
 * filled, and its slot says so in words, because a pattern is not something a
 * screen reader can see (decision 13). A month with no bar keeps its slot and
 * its letter, so the year never looks shorter than twelve months; one that
 * exists without a figure gets a dot on the line.
 *
 * Every value the columns draw is also the list's under the card, which is the
 * chart's table: no number rides the columns, and nothing waits behind a hover
 * a phone cannot do. Each slot reads out its month, its figure and, where it
 * applies, «вместе с курсами».
 *
 * The heights are the one place an amount becomes a float: to draw it, never
 * to show it (ADR 0001).
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { Motion } from 'motion-v';
import { firstDayOf } from '@magermoney/domain';
import { AmountLockup, columnRise, type AmountLocale } from '@magermoney/ui';
import { formatMonthNameStart, type DateLocale } from '@/shared/dates/format';
import type { ResultsSlot, SlotState } from '../application/results-view';

const props = defineProps<{ slots: readonly ResultsSlot[]; year: number }>();

const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);
const dateLocale = computed(() => locale.value as DateLocale);

/** Where the zero line falls, as a share of the height from the top, and how much height a unit takes. */
const scale = computed(() => {
  const values = props.slots.flatMap((s) => (s.saved ? [s.saved.amount.toNumber()] : []));
  const up = Math.max(0, ...values);
  const down = Math.max(0, ...values.map((v) => -v));
  const range = up + down;
  return { zero: range === 0 ? 1 : up / range, range };
});

const pct = (share: number) => `${(share * 100).toFixed(3)}%`;

/** The column's box: its edge on the zero line, its far end at its value. */
function column(slot: ResultsSlot) {
  const v = slot.saved?.amount.toNumber() ?? 0;
  const { zero, range } = scale.value;
  const length = range === 0 ? 0 : Math.abs(v) / range;
  return v < 0
    ? { below: true, style: { top: pct(zero), height: pct(length) } }
    : { below: false, style: { bottom: pct(1 - zero), height: pct(length) } };
}

const initials = computed(() =>
  props.slots.map((s) =>
    new Intl.DateTimeFormat(locale.value === 'ru' ? 'ru-RU' : 'en-US', { month: 'narrow' }).format(
      new Date(`${firstDayOf(s.month)}T12:00:00`),
    ),
  ),
);

const WITHOUT_BAR: Record<Exclude<SlotState, 'saved'>, string> = {
  open: 'results.bars.open',
  start: 'results.bars.start',
  notConvertible: 'results.bars.notConvertible',
};

/** What a slot with no figure says in place of one. */
function withoutBar(state: SlotState): string {
  return state === 'saved' ? '' : t(WITHOUT_BAR[state]);
}

const HATCH =
  'bg-[repeating-linear-gradient(135deg,currentColor_0_1.5px,transparent_1.5px_4px)] shadow-[inset_0_0_0_1.5px_currentColor]';
</script>

<template>
  <figure class="flex flex-col gap-2" aria-labelledby="results-bars-title">
    <figcaption id="results-bars-title" class="sr-only">
      {{ t('results.bars.title', { year }) }}
    </figcaption>

    <div class="relative h-32">
      <!-- Zero: the line every column stands on or hangs from. -->
      <span
        aria-hidden="true"
        class="absolute inset-x-0 h-px bg-line-strong/60"
        :style="{ top: pct(scale.zero) }"
      />
      <ol class="relative grid h-full grid-cols-12 gap-1">
        <li
          v-for="(slot, i) in slots"
          :key="`${slot.month.year}-${slot.month.month}`"
          class="relative h-full"
          data-testid="results-bar"
          :data-hatched="slot.hatched ? 'true' : 'false'"
          :data-state="slot.state"
        >
          <span class="sr-only">
            {{ formatMonthNameStart(firstDayOf(slot.month), dateLocale) }}:
            <AmountLockup
              v-if="slot.saved"
              :amount="slot.saved.amount.toFixed()"
              :code="slot.saved.currency.code"
              :scale="slot.saved.currency.scale"
              :locale="amountLocale"
              variant="change"
            />
            <template v-else>{{ withoutBar(slot.state) }}</template>
            <template v-if="slot.hatched">, {{ t('results.bars.withRates') }}</template>
          </span>

          <span
            v-if="slot.saved"
            aria-hidden="true"
            class="absolute inset-x-0 flex min-h-0.5 justify-center"
            :style="column(slot).style"
          >
            <Motion
              as="span"
              v-bind="columnRise(i)"
              class="block h-full w-full max-w-4 md:max-w-6 forced-colors:text-[CanvasText] forced-colors:forced-color-adjust-none"
              :class="[
                column(slot).below
                  ? 'origin-top rounded-b-[4px] text-negative'
                  : 'origin-bottom rounded-t-[4px] text-positive',
                slot.saved.isZero() && 'text-muted-foreground',
                slot.hatched ? HATCH : 'bg-current',
              ]"
            />
          </span>
          <!--
            A month that exists but has no figure (the first one, or one the
            display currency cannot show) gets a dot on the line; a month not
            closed yet keeps its slot and nothing else.
          -->
          <span
            v-else-if="slot.state !== 'open'"
            aria-hidden="true"
            class="absolute inset-x-0 flex -translate-y-1/2 justify-center"
            :style="{ top: pct(scale.zero) }"
          >
            <span class="block size-1.5 rounded-full bg-muted-foreground" />
          </span>
        </li>
      </ol>
    </div>

    <ol
      aria-hidden="true"
      class="grid grid-cols-12 gap-1 text-center font-mono text-2xs tracking-[0.08em] text-muted-foreground uppercase"
    >
      <li v-for="(letter, i) in initials" :key="i">
        {{ letter }}
      </li>
    </ol>
  </figure>
</template>
