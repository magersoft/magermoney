<script setup lang="ts">
/**
 * The year as twelve columns, January to December (spec §6, "Итоги"): a month
 * that added to the capital rises above the zero line, one that took from it
 * hangs below. The scale is one for all the years and its ends are written on
 * it, so two years can be compared by eye and an empty top is an honest one.
 *
 * A column is chosen the way a radio button is, because it is one: one stop
 * for the keyboard, arrows from month to month, and a name with the month and
 * its figure in it. The whole height of the slot takes the tap, not the ink of
 * the column, or a month that put nothing aside could not be pressed. A month
 * nobody closed has nothing to read and cannot be chosen; it keeps its slot
 * and its letter, so the year never looks shorter than twelve months.
 *
 * Direction carries the sign, colour repeats it. A month whose Saved has the
 * rate moves inside is hatched instead of filled, and its name says so in
 * words (decision 13). One that exists without a figure gets a dot on the line.
 *
 * The heights are the one place an amount becomes a float: to draw it, never
 * to show it (ADR 0001).
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { Motion } from 'motion-v';
import { firstDayOf, monthKey } from '@magermoney/domain';
import { AmountLockup, columnRise } from '@magermoney/ui';
import { formatMonthNameStart, type DateLocale } from '@/shared/dates/format';
import type { ResultsSlot, SlotState } from '../application/results-view';
import { barOn, type SavedScale } from '../application/saved-scale';
import { HATCH, INK_KEPT, lockup } from './lockup';

const { slots, scale } = defineProps<{
  slots: readonly ResultsSlot[];
  scale: SavedScale;
  /** The ends of the scale, written out; an end the scale does not have is empty. */
  ends: { up: string; down: string };
  /** The month being read, as the address writes it. */
  selected: string;
  title: string;
}>();
const emit = defineEmits<{ select: [month: string] }>();

const { t, locale } = useI18n();
const pct = (share: number) => `${(share * 100).toFixed(3)}%`;
/** The zero line, from the bottom. */
const zero = computed(() => barOn(scale, 0).zero);

const columns = computed(() =>
  slots.map((slot) => {
    const day = firstDayOf(slot.month);
    const bar = barOn(scale, slot.row?.saved?.amount.toNumber() ?? 0);
    return {
      ...slot,
      key: monthKey(slot.month),
      name: formatMonthNameStart(day, locale.value as DateLocale),
      letter: new Intl.DateTimeFormat(locale.value === 'ru' ? 'ru-RU' : 'en-US', {
        month: 'narrow',
      }).format(new Date(`${day}T12:00:00`)),
      below: bar.below,
      style: {
        height: pct(bar.size),
        ...(bar.below ? { top: pct(1 - bar.zero) } : { bottom: pct(bar.zero) }),
      },
    };
  }),
);

const WITHOUT_BAR: Record<Exclude<SlotState, 'saved'>, string> = {
  open: 'results.bars.open',
  start: 'results.bars.start',
  notConvertible: 'results.bars.notConvertible',
};
</script>

<template>
  <fieldset class="flex min-w-0 flex-col">
    <legend class="sr-only">
      {{ title }}
    </legend>
    <p
      class="h-4 text-xs text-muted-foreground tabular-nums"
      aria-hidden="true"
      data-testid="results-scale-up"
    >
      {{ ends.up }}
    </p>
    <!-- The plot, a line of room for the end below zero whether there is one or not, and the letters. -->
    <div class="relative grid h-46 grid-cols-12 md:h-62">
      <span aria-hidden="true" class="absolute inset-x-0 top-0 bottom-10">
        <span v-if="ends.up" class="absolute inset-x-0 top-0 h-px bg-line-strong/40" />
        <span
          class="absolute inset-x-0 h-px bg-foreground/60"
          :style="{ bottom: pct(zero) }"
          data-testid="results-zero"
        />
        <span
          v-if="ends.down"
          class="absolute inset-x-0 bottom-0 h-px bg-line-strong/40"
          data-testid="results-scale-down"
        >
          <span class="absolute top-0 text-xs text-muted-foreground tabular-nums">{{
            ends.down
          }}</span>
        </span>
      </span>
      <label
        v-for="(slot, i) in columns"
        :key="slot.key"
        class="relative block h-full rounded-md outline-offset-[-2px] transition-colors duration-fast has-focus-visible:outline-2 has-focus-visible:outline-ring motion-reduce:transition-none"
        :class="
          slot.row
            ? slot.key === selected
              ? 'cursor-pointer bg-foreground/8'
              : 'cursor-pointer hover:bg-foreground/4'
            : ''
        "
        data-testid="results-bar"
        :data-hatched="slot.row?.includesRevaluation ? 'true' : 'false'"
        :data-state="slot.state"
      >
        <input
          type="radio"
          name="results-month"
          class="sr-only"
          :value="slot.key"
          :checked="slot.key === selected"
          :disabled="!slot.row"
          @change="emit('select', slot.key)"
        />
        <span class="sr-only">
          {{ slot.name }}:
          <AmountLockup
            v-if="slot.row?.saved"
            v-bind="lockup(slot.row.saved, locale)"
            variant="change"
          />
          <template v-else-if="slot.state !== 'saved'">{{ t(WITHOUT_BAR[slot.state]) }}</template>
          <template v-if="slot.row?.includesRevaluation"
            >, {{ t('results.bars.withRates') }}</template
          >
        </span>

        <span aria-hidden="true" class="absolute inset-x-0 top-0 bottom-10">
          <span
            v-if="slot.row?.saved && !slot.row.saved.isZero()"
            class="absolute inset-x-1 flex min-h-0.5 justify-center"
            :style="slot.style"
          >
            <Motion
              as="span"
              v-bind="columnRise(i)"
              class="block h-full w-full max-w-4 md:max-w-8"
              :class="[
                INK_KEPT,
                slot.below
                  ? 'origin-top rounded-b-[4px] text-negative'
                  : 'origin-bottom rounded-t-[4px] text-positive',
                slot.row.includesRevaluation ? HATCH : 'bg-current',
              ]"
            />
          </span>
          <!-- On record, with nothing put aside or no figure to draw: a dot on the line. -->
          <span
            v-else-if="slot.row"
            class="absolute inset-x-0 flex translate-y-1/2 justify-center"
            :style="{ bottom: pct(zero) }"
          >
            <span class="block size-1.5 rounded-full bg-muted-foreground" />
          </span>
        </span>
        <span
          aria-hidden="true"
          class="absolute inset-x-0 bottom-0 flex h-6 items-center justify-center font-mono text-2xs uppercase after:absolute after:inset-x-1.5 after:bottom-0 after:h-0.5 after:rounded-full"
          :class="
            slot.key === selected
              ? 'font-semibold text-foreground after:bg-primary'
              : slot.row
                ? 'text-foreground'
                : 'text-muted-foreground'
          "
        >
          {{ slot.letter }}
        </span>
      </label>
    </div>
  </fieldset>
</template>
