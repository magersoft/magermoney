<script setup lang="ts">
/**
 * One day of a list, with its date down the left edge: the number is what the
 * eye runs down, and a day with one row costs one row instead of a heading and
 * a card. Goes inside a `ul`; the rows go in the slot, each an `li`.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { IsoDate } from '@magermoney/domain';
import { formatDayAndMonth, type DateLocale } from './format';

const { day, showYear } = defineProps<{
  day: IsoDate;
  /** A journal can span years, unlike the rows of a selected month. */
  showYear?: boolean;
}>();

const { locale } = useI18n();
const parts = computed(() => {
  const at = new Date(`${day}T12:00:00`);
  const intl = locale.value === 'ru' ? 'ru-RU' : 'en-US';
  return {
    day: at.getDate(),
    year: at.getFullYear() === new Date().getFullYear() ? null : at.getFullYear(),
    month: new Intl.DateTimeFormat(intl, { month: 'short' }).format(at).replace('.', ''),
    full: formatDayAndMonth(day, locale.value as DateLocale),
  };
});
</script>

<template>
  <li class="@container flex flex-wrap items-start">
    <time
      :datetime="day"
      class="flex w-full shrink-0 items-center gap-1 px-2 py-2 @[14rem]:w-12 @[14rem]:flex-col @[14rem]:gap-0 @[14rem]:px-0"
    >
      <span class="sr-only">{{ parts.full }}</span>
      <span aria-hidden="true" class="text-lg font-medium tabular-nums">{{ parts.day }}</span>
      <span aria-hidden="true" class="text-xs text-muted-foreground">{{ parts.month }}</span>
      <span
        v-if="showYear && parts.year"
        aria-hidden="true"
        class="text-xs text-muted-foreground"
        >{{ parts.year }}</span
      >
    </time>
    <ul class="min-w-0 basis-full @[14rem]:flex-1">
      <slot />
    </ul>
  </li>
</template>
