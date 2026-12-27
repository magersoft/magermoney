<script setup lang="ts">
/**
 * Which day's rates a total rests on, and the way to them. Rates two days old
 * are normal over a weekend's silence and not after that: then the line stops
 * being quiet. The day is the oldest rate's (`oldestRate`), one line a screen.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { ChevronRightIcon, TriangleAlertIcon } from '@lucide/vue';
import { daysBetween, type IsoDate } from '@magermoney/domain';
import { formatDayAndMonth, type DateLocale } from '@/shared/dates/format';
import { todayIso } from '../domain';

/** Rates this many days old no longer pass for today's. */
const STALE_AFTER = 2;

const { date } = defineProps<{ date: IsoDate }>();
const { t, locale } = useI18n();
const dateLocale = computed(() => locale.value as DateLocale);
const stale = computed(() => daysBetween(date, todayIso()) >= STALE_AFTER);
</script>

<template>
  <RouterLink
    to="/settings/rates"
    :data-stale="stale || undefined"
    class="-mx-2 flex items-center gap-1.5 self-start rounded-lg px-2 py-1 text-sm outline-offset-2 hover:bg-surface-sunken focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-11"
    :class="stale ? 'font-medium text-warning' : 'text-muted-foreground'"
  >
    <TriangleAlertIcon v-if="stale" aria-hidden="true" class="size-4 shrink-0" />
    <span>{{
      t(stale ? 'rates.note.stale' : 'rates.note.at', { date: formatDayAndMonth(date, dateLocale) })
    }}</span>
    <span class="sr-only">. {{ t('rates.note.open') }}</span>
    <ChevronRightIcon aria-hidden="true" class="size-3.5 shrink-0" />
  </RouterLink>
</template>
