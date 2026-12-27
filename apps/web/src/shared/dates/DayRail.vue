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

const { day } = defineProps<{ day: IsoDate }>();

const { locale } = useI18n();
const parts = computed(() => {
  const at = new Date(`${day}T12:00:00`);
  const intl = locale.value === 'ru' ? 'ru-RU' : 'en-US';
  return {
    day: at.getDate(),
    month: new Intl.DateTimeFormat(intl, { month: 'short' }).format(at).replace('.', ''),
    full: formatDayAndMonth(day, locale.value as DateLocale),
  };
});
</script>

<template>
  <li class="flex items-start">
    <time :datetime="day" class="flex w-[min(3rem,15vw)] shrink-0 flex-col items-center py-2">
      <span class="sr-only">{{ parts.full }}</span>
      <span aria-hidden="true" class="text-lg font-medium tabular-nums">{{ parts.day }}</span>
      <span aria-hidden="true" class="text-xs text-muted-foreground">{{ parts.month }}</span>
    </time>
    <ul class="min-w-0 flex-1">
      <slot />
    </ul>
  </li>
</template>
