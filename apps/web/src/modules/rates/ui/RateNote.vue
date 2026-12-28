<script setup lang="ts">
/**
 * The oldest rate behind a total, and the way to it. From two days on, warn.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { ChevronRightIcon, TriangleAlertIcon } from '@lucide/vue';
import type { IsoDate } from '@magermoney/domain';
import { formatDayAndMonth, type DateLocale } from '@/shared/dates/format';
import { isStaleRate } from '../domain';

const { date, codes = [] } = defineProps<{ date: IsoDate; codes?: string[] }>();
const { t, locale } = useI18n();
const dateLocale = computed(() => locale.value as DateLocale);
const stale = computed(() => isStaleRate(date));
const message = computed(() => {
  if (!stale.value) return 'rates.note.at';
  if (!codes.length) return 'rates.note.stale';
  return codes.length === 1 ? 'rates.outdated' : 'rates.outdatedGroup';
});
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
      t(message, {
        code: codes.join(', '),
        date: formatDayAndMonth(date, dateLocale),
      })
    }}</span>
    <span class="sr-only">. {{ t('rates.note.open') }}</span>
    <ChevronRightIcon aria-hidden="true" class="size-3.5 shrink-0" />
  </RouterLink>
</template>
