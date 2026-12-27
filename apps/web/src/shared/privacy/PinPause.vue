<script setup lang="ts">
/** How long the pause after five wrong PINs still lasts. The slot says what can be done meanwhile. */
import { useI18n } from 'vue-i18n';
import type { PinPause } from './use-pin-pause';

defineProps<{ pause: PinPause }>();
const { t } = useI18n();
</script>

<template>
  <template v-if="pause.on.value">
    <!-- Heard once. The figures below change every second, and a reader would never stop. -->
    <p role="alert" class="sr-only">
      {{ t('lock.pausedFor', { n: pause.from.value }, pause.from.value) }}
    </p>
    <p aria-hidden="true" class="text-sm leading-relaxed tabular-nums">
      {{ t('lock.paused', { time: pause.time.value }) }}
    </p>
    <p v-if="$slots.default" class="text-sm leading-relaxed text-muted-foreground">
      <slot />
    </p>
  </template>
  <p v-else-if="pause.over.value" role="status" class="text-sm">
    {{ t('lock.pauseOver') }}
  </p>
</template>
