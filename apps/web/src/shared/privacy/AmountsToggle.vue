<script setup lang="ts">
/**
 * The eye beside the capital. It shows how things stand — an open eye while
 * amounts are read, a crossed one while they are not — and its name stays the
 * same, so a screen reader hears one button that is pressed or is not.
 */
import { EyeIcon, EyeOffIcon } from '@lucide/vue';
import { useI18n } from 'vue-i18n';
import { useAmountsSwitch } from './use-amounts-switch';

const { t } = useI18n();
const { hidden, hide } = useAmountsSwitch();
</script>

<template>
  <button
    type="button"
    :aria-label="t('privacy.hide')"
    :aria-pressed="hidden"
    class="text-muted-foreground hover:bg-surface-sunken hover:text-ink focus-visible:outline-ring duration-fast grid size-[44px] place-items-center rounded-full outline-offset-2 transition-colors focus-visible:outline-2"
    @click="hide(!hidden)"
  >
    <component :is="hidden ? EyeOffIcon : EyeIcon" aria-hidden="true" class="size-[20px]" />
  </button>
</template>
