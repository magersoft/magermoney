<script setup lang="ts">
/**
 * What stands where an amount is typed while amounts are hidden. The input is
 * gone from the page with its value; the draft stays in the field's component,
 * and pressing here asks to show it.
 */
import { computed, useAttrs, useId } from 'vue';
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

/*
 * What the form hands the field it stands for. Its own description comes first
 * and the form's after it; what only an input can be — required, invalid — is
 * left out, and is there again as soon as the input is.
 */
defineOptions({ inheritAttrs: false });
const attrs = useAttrs();
const INPUT_ONLY = ['aria-required', 'aria-invalid'];
const button = computed(() => ({
  ...Object.fromEntries(Object.entries(attrs).filter(([name]) => !INPUT_ONLY.includes(name))),
  'aria-describedby': [hint, attrs['aria-describedby']].filter(Boolean).join(' '),
}));
</script>

<template>
  <button
    v-bind="button"
    type="button"
    data-slot="hidden-field"
    :class="cn('flex items-center justify-between gap-3 text-left', props.class)"
    @click="revealFirst(props.onRevealed)"
  >
    <span aria-hidden="true">{{ AMOUNT_MASK }}</span>
    <span :id="hint" class="sr-only">{{ hiddenAmountLabel() }}. {{ revealAmountsLabel() }}</span>
    <EyeIcon aria-hidden="true" class="text-muted-foreground size-5 shrink-0" />
  </button>
</template>
