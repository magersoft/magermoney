<script setup lang="ts">
/**
 * What stands where an amount is typed while amounts are hidden. The input is
 * gone from the page with its value; the draft stays in the field's component,
 * and pressing here asks to show it.
 */
import { useId } from 'vue';
import type { HTMLAttributes } from 'vue';
import { EyeIcon } from '@lucide/vue';
import {
  AMOUNT_MASK,
  hiddenAmountLabel,
  revealAmountsLabel,
  revealFirst,
} from '../../lib/amount-privacy';
import { cn } from '../../lib/utils';

/* A function and not an event: by the time the amounts are shown this button is gone, and a gone component emits nothing. */
const props = defineProps<{ onRevealed: () => void; class?: HTMLAttributes['class'] }>();
/* A label tied to the field names this button; what it hides is said after the name. */
const hint = useId();
</script>

<template>
  <button
    type="button"
    data-slot="hidden-field"
    :aria-describedby="hint"
    :class="cn('flex items-center justify-between gap-3 text-left', props.class)"
    @click="revealFirst(props.onRevealed)"
  >
    <span aria-hidden="true">{{ AMOUNT_MASK }}</span>
    <span :id="hint" class="sr-only">{{ hiddenAmountLabel() }}. {{ revealAmountsLabel() }}</span>
    <EyeIcon aria-hidden="true" class="text-muted-foreground size-5 shrink-0" />
  </button>
</template>
