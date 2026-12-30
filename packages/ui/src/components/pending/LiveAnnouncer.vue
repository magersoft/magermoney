<script setup lang="ts">
/**
 * The one place `announce` speaks from. It stands at the root of the app and is there
 * before anything is said. A dialog that hides the page behind it leaves out whatever
 * has `aria-live`, so this is heard from an open sheet too.
 *
 * It is fixed, out of what scrolls: at the foot of the page WebKit held on to it as the
 * thing not to be moved, and took the page down with it when the screen above changed.
 */
import { announced } from '../../lib/announce';
</script>

<template>
  <p aria-live="polite" class="sr-only top-0 left-0 fixed" data-slot="announcer">
    <!-- A new piece of the page each time: one that only keeps its words is not read out again. -->
    <span :key="announced.turn">{{ announced.text }}</span>
  </p>
</template>
