<script setup lang="ts">
/**
 * How "Forgot PIN" ended once the person had signed in again, for as long as the
 * lock is still there. That it came off is said in `PinResetDone`, over the open
 * app.
 */
import { computed, onScopeDispose, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { Button } from '@magermoney/ui';
import { usePinReset } from '@/modules/auth';
import ReloadButton from '@/shared/layout/ReloadButton.vue';

const emit = defineEmits<{ again: [] }>();
const { t } = useI18n();
const reset = usePinReset();

/** A stalled device has no answer to wait for. */
const SLOW = 5000;
const slow = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined;
watch(
  reset.state,
  (state) => {
    clearTimeout(timer);
    slow.value = false;
    if (state === 'working') timer = setTimeout(() => (slow.value = true), SLOW);
  },
  { immediate: true },
);
onScopeDispose(() => clearTimeout(timer));

const shown = computed(() => {
  switch (reset.state.value) {
    case 'working':
      return slow.value ? { text: t('pinReset.workingSlow'), reload: true } : null;
    case 'unavailable':
    case 'unreadable':
      return {
        text: t(reset.state.value === 'unavailable' ? 'pinReset.notRemoved' : 'pinReset.notRead'),
        action: t('pinReset.retry'),
        run: () => void reset.retry(),
      };
    case 'expired':
      return {
        text: t('pinReset.expired'),
        action: t('pinReset.again'),
        run: () => emit('again'),
      };
    case 'rejected':
      return { text: t('pinReset.rejected') };
    default:
      return null;
  }
});
</script>

<template>
  <p v-if="reset.state.value === 'working' && !slow" role="status">
    {{ t('pinReset.working') }}
  </p>
  <div v-else-if="shown" class="space-y-3 rounded-xl bg-surface p-4 shadow-card">
    <p role="alert" class="text-sm leading-relaxed">
      {{ shown.text }}
    </p>
    <ReloadButton
      v-if="shown.reload"
      variant="outline"
      class="h-auto min-h-11 whitespace-normal"
      data-testid="reset-again"
    >
      {{ t('pinReset.reload') }}
    </ReloadButton>
    <Button
      v-else-if="shown.action"
      type="button"
      variant="outline"
      class="h-auto min-h-11 whitespace-normal"
      data-testid="reset-again"
      @click="shown.run"
    >
      {{ shown.action }}
    </Button>
  </div>
</template>
