<script setup lang="ts">
/**
 * Whether last month can be closed yet (spec, "Close reminder"): waiting for
 * the pay due by the 10th, or ready. It never blocks — both states are the way
 * to the close, because the owner may know better than the reminder (pay
 * that came into an account with no receipt recorded).
 *
 * One quiet row, not a banner: it is a nudge that sits on Home for days. The
 * accent goes on the icon only once there is something to do.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';
import { CalendarCheckIcon, ChevronRightIcon, HourglassIcon } from '@lucide/vue';
import { firstDayOf, type CloseReminder } from '@magermoney/domain';
import { formatMonthName, formatMonthNameStart, type DateLocale } from '@/shared/dates/format';

const props = defineProps<{ reminder: CloseReminder }>();

const { t, locale } = useI18n();
const day = computed(() => firstDayOf(props.reminder.month));
const dateLocale = computed(() => locale.value as DateLocale);
</script>

<template>
  <RouterLink
    :to="{ name: 'close-month' }"
    class="flex min-h-14 items-center gap-[12px] rounded-xl bg-surface px-4 py-3 shadow-card outline-offset-2 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
    data-testid="dash-close-reminder"
    :data-state="reminder.state"
  >
    <span
      aria-hidden="true"
      class="grid size-[36px] shrink-0 place-items-center rounded-full bg-surface-sunken"
      :class="reminder.state === 'ready' ? 'text-accent-foreground' : 'text-muted-foreground'"
    >
      <CalendarCheckIcon v-if="reminder.state === 'ready'" class="size-[18px]" />
      <HourglassIcon v-else class="size-[18px]" />
    </span>
    <span class="min-w-0 flex-1 text-sm text-ink">
      <template v-if="reminder.state === 'waiting'">
        <span class="font-medium">{{
          t('dashboard.closeReminder.waiting', {
            month: formatMonthNameStart(day, dateLocale),
          })
        }}</span>
        <span class="text-muted-foreground">
          ·
          {{
            t('dashboard.closeReminder.waitingFor', { names: reminder.pending.join(', ') })
          }}</span
        >
        <span class="sr-only">{{ t('dashboard.closeReminder.open') }}</span>
      </template>
      <span v-else class="font-medium">{{
        t('dashboard.closeReminder.ready', { month: formatMonthName(day, dateLocale) })
      }}</span>
    </span>
    <ChevronRightIcon aria-hidden="true" class="size-[16px] shrink-0 text-muted-foreground" />
  </RouterLink>
</template>
