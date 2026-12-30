<script setup lang="ts">
/**
 * The record before, at the foot of a sheet that has gone on to the next one:
 * what was written, where, and a way to take it back (`useRecordedInPlace`). It
 * is told apart from what the sheet asks now by its first words and by its
 * place, away from the name at the top.
 *
 * Its place is there from the start, with the words of the slot in it until
 * there is a record: a sheet stands on its lower edge, so a line that came in
 * later would move all that is above it from under a finger.
 */
import { computed, useId } from 'vue';
import { useI18n } from 'vue-i18n';
import { Button } from '@magermoney/ui';
import type { RecordedInPlace } from './use-recorded';

const {
  line,
  disabled = false,
  compact = false,
} = defineProps<{
  line: Pick<RecordedInPlace, 'last' | 'undoing' | 'outcome'>;
  disabled?: boolean;
  /** The line says what was recorded in its own words. */
  compact?: boolean;
}>();
const emit = defineEmits<{ undo: [event: MouseEvent] }>();

const { t } = useI18n();
const id = useId();
const title = computed(() => {
  if (line.outcome.value !== undefined) return t(line.outcome.value);
  return t(line.last.value?.parked ? 'written.lastParked' : 'written.last');
});
</script>

<template>
  <div
    class="border-border/60 mb-2 flex flex-wrap items-center gap-x-3 border-t pt-2"
    data-testid="recorded-line"
  >
    <p
      :id="id"
      role="status"
      aria-live="polite"
      class="grid min-h-11 min-w-0 grow content-center text-sm break-words"
      :class="compact ? 'basis-32' : 'basis-40'"
    >
      <template v-if="line.last.value">
        <span v-if="!compact" class="text-muted-foreground">{{ title }}</span>
        <span class="text-ink">{{ line.last.value.what() }}</span>
      </template>
      <span v-else class="text-muted-foreground"><slot /></span>
    </p>
    <Button
      v-if="line.last.value?.undo && line.outcome.value === undefined"
      type="button"
      variant="outline"
      class="h-auto min-h-11 max-w-full whitespace-normal"
      :disabled="disabled"
      :pending="line.undoing.value"
      :pending-label="t('written.undoing')"
      reserve
      :aria-describedby="id"
      data-testid="recorded-undo"
      @mousedown.prevent
      @click="emit('undo', $event)"
    >
      {{ t('written.undo') }}
    </Button>
  </div>
</template>
