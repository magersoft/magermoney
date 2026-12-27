<script setup lang="ts">
/**
 * A chart, a scene or a note that would give amounts away by its shape or its
 * words. While amounts are hidden the slot is not rendered at all, so nothing
 * of it is left to read, and a neutral place of the same size stands instead:
 * give it the figure's own size in `class`.
 *
 * `label` names the figure without a value in it: «Капитал по месяцам».
 */
import { EyeOffIcon } from '@lucide/vue';
import type { HTMLAttributes } from 'vue';
import { amountsHidden, hiddenAmountLabel } from '../../lib/amount-privacy';
import { cn } from '../../lib/utils';

const props = defineProps<{ label: string; class?: HTMLAttributes['class'] }>();
</script>

<template>
  <div
    v-if="amountsHidden()"
    data-slot="hidden-figure"
    role="img"
    :aria-label="`${props.label}. ${hiddenAmountLabel()}`"
    :class="
      cn(
        'bg-surface-sunken text-muted-foreground grid min-h-16 w-full place-items-center rounded-xl',
        props.class,
      )
    "
  >
    <EyeOffIcon aria-hidden="true" class="size-5" />
  </div>
  <slot v-else />
</template>
