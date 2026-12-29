<script setup lang="ts">
/**
 * A wait of something that is not a button: a list to choose from, a switch, a row that
 * was asked to go. The same ring and words by the same rule of time (`usePendingLook`).
 * It draws itself only while it has to, so give it a place where its coming moves nothing.
 */
import { watch } from 'vue';
import { announce } from '../../lib/announce';
import { usePendingLook } from '../../lib/pending';
import PendingRing from './PendingRing.vue';

const props = defineProps<{ pending: boolean; label: string }>();
const shown = usePendingLook(() => props.pending);
watch(shown, (now) => now && props.pending && announce(props.label), { immediate: true });
</script>

<template>
  <span
    v-if="shown"
    aria-hidden="true"
    data-slot="pending-line"
    class="text-muted-foreground inline-flex items-center gap-1.5 text-sm"
  >
    <PendingRing />
    <span>{{ props.label }}</span>
  </span>
</template>
