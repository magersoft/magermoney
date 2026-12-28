<script setup lang="ts">
/**
 * The server refused to give a newer answer, so the one on the screen is what
 * the device kept. It says when it is from, so the old is never taken for the
 * new. Without a network or a server the shell says the same (`ConnectionMark`).
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { formatDateTime, type DateLocale } from '@/shared/dates/format';

const { savedAt, failed, pending } = defineProps<{
  savedAt: number | null;
  failed: boolean;
  pending: boolean;
}>();
const emit = defineEmits<{ retry: [] }>();
const { t, locale } = useI18n();
const date = computed(() =>
  savedAt === null
    ? null
    : formatDateTime(new Date(savedAt).toISOString(), locale.value as DateLocale),
);
const shown = computed(() => date.value !== null && failed);
</script>

<template>
  <!-- The place is there from the start: a live region speaks of what changes in it. -->
  <div role="status" :class="!shown && 'sr-only'">
    <p
      v-if="shown"
      class="flex flex-wrap items-center gap-x-3 rounded-xl bg-surface-sunken px-4 py-1 text-sm"
      data-testid="results-stored"
    >
      <span class="py-2.5">{{ t('results.stored', { date }) }}</span>
      <button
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
