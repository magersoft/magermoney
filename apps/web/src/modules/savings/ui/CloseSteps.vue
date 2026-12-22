<script setup lang="ts">
/**
 * Where the close is: two steps, and the one the person is on. The order is
 * real — the result is read off the balances the first step settles — so the
 * steps are an ordered list, and the current one says so to a screen reader
 * (`aria-current="step"`), not only to the eye.
 *
 * The bars are ink, not the accent: the accent belongs to the bar's one
 * action, and a second blue thing on the screen would compete with it.
 */
import { useI18n } from 'vue-i18n';

export type CloseStep = 'balances' | 'result';

const props = defineProps<{ current: CloseStep }>();
const { t } = useI18n();
const STEPS: readonly CloseStep[] = ['balances', 'result'];
const reached = (s: CloseStep) => STEPS.indexOf(s) <= STEPS.indexOf(props.current);
</script>

<template>
  <ol :aria-label="t('close.steps.label')" class="grid grid-cols-2 gap-2" data-testid="close-steps">
    <li
      v-for="s in STEPS"
      :key="s"
      :aria-current="s === current ? 'step' : undefined"
      class="flex flex-col gap-1.5"
    >
      <span
        aria-hidden="true"
        class="h-1 rounded-full transition-colors duration-base ease-out-quart motion-reduce:transition-none"
        :class="reached(s) ? 'bg-foreground' : 'bg-surface-sunken'"
      />
      <span
        class="text-xs font-medium"
        :class="s === current ? 'text-foreground' : 'text-muted-foreground'"
      >
        {{ t(`close.steps.${s}`) }}
      </span>
    </li>
  </ol>
</template>
