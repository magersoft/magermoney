<script setup lang="ts">
/**
 * An amount already written out by `format.ts`, for a line of its own in a list.
 * Hidden, the eye gets the mask and a screen reader the words and the currency:
 * bullets are read out one by one, or not at all.
 */
import { amountsHidden, hiddenAmountLabel } from '@magermoney/ui';

defineProps<{ text: string; code: string }>();
</script>

<template>
  <span v-if="amountsHidden()"
    ><span aria-hidden="true">{{ text }}</span
    ><span class="sr-only">{{ hiddenAmountLabel() }}, {{ code }}</span></span
  >
  <span v-else>{{ text }}</span>
</template>
