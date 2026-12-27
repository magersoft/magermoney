<script setup lang="ts">
/**
 * The answer on the screen is the one the device kept: there is no connection,
 * or the server did not give a newer one. It says when it is from, so the old
 * is never taken for the new.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { formatDateTime, type DateLocale } from '@/shared/dates/format';
import { useOnline } from '@/shared/api/online';

const { savedAt, failed, pending } = defineProps<{
  savedAt: number | null;
  /** There is a connection, and the refresh still failed. */
  failed: boolean;
  pending: boolean;
}>();
const emit = defineEmits<{ retry: [] }>();
const { t, locale } = useI18n();
const online = useOnline();
const date = computed(() =>
  savedAt === null
    ? null
    : formatDateTime(new Date(savedAt).toISOString(), locale.value as DateLocale),
);
const shown = computed(() => date.value !== null && (!online.value || failed));
</script>

<template>
  <!-- The place is there from the start: a live region speaks of what changes in it. -->
  <div role="status" :class="!shown && 'sr-only'">
    <p
      v-if="shown"
      class="flex flex-wrap items-center gap-x-3 rounded-xl bg-surface-sunken px-4 py-1 text-sm"
      data-testid="results-stored"
    >
      <span class="py-2.5">{{
        t(`results.stored.${online ? 'failed' : 'offline'}`, { date })
      }}</span>
      <button
        v-if="online"
        type="button"
        class="min-h-11 rounded-lg font-medium text-accent-foreground outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
        :aria-disabled="pending || undefined"
        @click="!pending && emit('retry')"
      >
        {{ t(pending ? 'readState.retrying' : 'results.error.retry') }}
      </button>
    </p>
  </div>
</template>
