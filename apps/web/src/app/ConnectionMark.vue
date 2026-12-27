<script setup lang="ts">
/**
 * One line on the connection and on how old the screen is. It is text and not a
 * card: nothing is asked of the person, and the app itself asks the server
 * again. Where it stands is the shell's (`mark` in `AppShell`). Only text that
 * takes a second line, twice the size on a narrow phone, moves the screen.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { formatDate, formatDateTime, formatTime, type DateLocale } from '@/shared/dates/format';
import { useConnectionMark } from './connection-mark';

const { mark, now } = useConnectionMark();
const { t, locale } = useI18n();

const when = computed(() => {
  if (!mark.value?.at) return null;
  const lang = locale.value as DateLocale;
  const at = new Date(mark.value.at).toISOString();
  const today = formatDate(at, lang) === formatDate(new Date(now.value).toISOString(), lang);
  return today ? formatTime(at, lang) : formatDateTime(at, lang);
});
</script>

<template>
  <p
    class="mx-auto px-2 text-center text-xs leading-4 text-balance text-muted-foreground"
    :class="mark && 'py-1'"
    :data-mark="mark?.state"
    data-testid="connection"
  >
    <!--
      Only the state is live, and its place is here from the start: it is said
      once, when it changes. The time is not, or it would be read out anew on
      every screen, whose data is of another time.
    -->
    <span role="status">
      <span v-if="mark" :class="mark.state === 'old' && 'sr-only'">{{
        `${t(`connection.${mark.state}`)} `
      }}</span>
    </span>
    <span v-if="when" class="inline-block" data-testid="connection-at">{{
      t('connection.asOf', { when })
    }}</span>
  </p>
</template>
