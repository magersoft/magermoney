<script setup lang="ts">
/**
 * After a sign-in that took a forgotten PIN off (ADR 0024). The device is open
 * to whoever holds it now, so a new PIN is offered once, and may be declined.
 */
import { inject, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { Button } from '@magermoney/ui';
import { PIN_RESET_KEY } from '@/modules/auth';
import { usePrivacy } from '@/shared/privacy';

const reset = inject(PIN_RESET_KEY, null);
const { enabled } = usePrivacy();
const router = useRouter();
const { t } = useI18n();

// Set some other way, here or in another tab: there is nothing left to offer. The old PIN
// itself is still `enabled` for a moment after `done`, so only a new one counts.
watch(enabled, (now) => void (now && reset?.state.value === 'done' && reset.dismiss()), {
  flush: 'sync',
});

function set() {
  reset?.dismiss();
  void router.push('/settings/lock');
}
</script>

<template>
  <!-- On a phone an account's card reaches up under the notice, so it keeps further off. -->
  <div
    v-if="reset?.state.value === 'done' && !enabled"
    class="mb-8 flex flex-wrap items-center justify-between gap-x-2 rounded-xl bg-surface py-1 ps-4 pe-2 text-sm shadow-card md:mb-4"
    data-testid="reset-done"
  >
    <p role="status" class="py-2">
      {{ t('pinReset.done') }}
    </p>
    <div class="-ms-4 flex flex-wrap sm:ms-0">
      <Button
        variant="link"
        class="h-auto min-h-11 whitespace-normal"
        data-testid="reset-set"
        @click="set"
      >
        {{ t('pinReset.set') }}
      </Button>
      <Button
        variant="ghost"
        class="h-auto min-h-11 whitespace-normal"
        data-testid="reset-later"
        @click="reset.dismiss()"
      >
        {{ t('pinReset.notNow') }}
      </Button>
    </div>
  </div>
</template>
