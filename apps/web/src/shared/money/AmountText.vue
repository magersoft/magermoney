<script setup lang="ts">
/**
 * An amount already written out by `format.ts`, for a line of its own in a list.
 * Hidden, the eye gets the mask and a screen reader the words and the currency:
 * bullets are read out one by one, or not at all.
 *
 * `flow` is the colour of what comes or goes; the sign is in the text already.
 */
import { amountsHidden, hiddenAmountLabel } from '@magermoney/ui';

defineProps<{ text: string; code: string; flow?: 'in' | 'out' | undefined }>();
</script>

<template>
  <span v-if="amountsHidden()"
    ><span aria-hidden="true">{{ text }}</span
    ><span class="sr-only">{{ hiddenAmountLabel() }}, {{ code }}</span></span
  >
  <span v-else :class="flow && (flow === 'in' ? 'text-inflow' : 'text-outflow')">{{ text }}</span>
</template>
