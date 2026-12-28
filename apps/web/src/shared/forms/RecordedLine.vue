<script setup lang="ts">
/**
 * The record before, at the foot of a sheet that has gone on to the next one:
 * what was written, where, and a way to take it back (`useRecordedInPlace`). It
 * is told apart from what the sheet asks now by its first words and by its
 * place, away from the name at the top.
 */
import { computed, useId } from 'vue';
import { useI18n } from 'vue-i18n';
import { Button } from '@magermoney/ui';
import type { RecordedInPlace } from './use-recorded';

const { line, disabled = false } = defineProps<{ line: RecordedInPlace; disabled?: boolean }>();
const emit = defineEmits<{ undo: [event: MouseEvent] }>();

const { t } = useI18n();
const id = useId();
const title = computed(() => {
  if (line.undoing.value) return t('written.undoing');
  if (line.outcome.value !== undefined) return t(line.outcome.value);
  return t(line.last.value?.parked ? 'written.lastParked' : 'written.last');
});
</script>

<template>
  <div
    v-if="line.last.value"
    class="border-border/60 mb-2 flex flex-wrap items-center gap-x-3 border-t pt-2"
    data-testid="recorded-line"
  >
    <p :id="id" role="status" class="min-w-0 grow basis-40 text-sm break-words">
      <span class="text-muted-foreground block">{{ title }}</span>
      <span class="text-ink block">{{ line.last.value.what() }}</span>
    </p>
    <Button
      v-if="line.last.value.undo && line.outcome.value === undefined"
      type="button"
      variant="outline"
      class="h-auto min-h-11 max-w-full whitespace-normal"
      :disabled="disabled"
      :aria-describedby="id"
      data-testid="recorded-undo"
      @mousedown.prevent
      @click="emit('undo', $event)"
    >
      {{ t('written.undo') }}
    </Button>
  </div>
</template>
