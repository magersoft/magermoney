<script setup lang="ts">
/**
 * A check on its way, and the way out of one that hangs. A PIN takes a moment to
 * check, and a line that came and went with it would only blink, so it is drawn
 * after a while. The button that was pressed says with `inside` that it waits, and
 * leaves the words to this line.
 */
import { useI18n } from 'vue-i18n';
import { Button, PendingRing } from '@magermoney/ui';

defineProps<{
  slow: boolean;
  /** It waits for its own code, so the device is not to blame. */
  loading?: boolean;
}>();
const emit = defineEmits<{ cancel: [] }>();
const { t } = useI18n();
</script>

<template>
  <div
    class="flex flex-wrap items-center justify-between gap-3 animate-in fade-in delay-400 fill-mode-backwards"
  >
    <p
      role="status"
      class="flex min-w-0 flex-1 items-center gap-2 text-sm leading-relaxed"
      :class="slow && loading ? 'basis-full' : 'basis-40'"
    >
      <PendingRing />
      {{ t(!slow ? 'lock.checking' : loading ? 'lock.loading' : 'lock.slow') }}
    </p>
    <Button
      type="button"
      variant="outline"
      class="h-auto min-h-11 max-w-full whitespace-normal"
      data-testid="lock-cancel"
      @click="emit('cancel')"
    >
      {{ t('lock.cancel') }}
    </Button>
  </div>
</template>
