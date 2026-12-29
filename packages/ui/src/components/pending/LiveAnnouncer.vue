<script setup lang="ts">
/**
 * The one place `announce` speaks from. It stands at the root of the app and is there
 * before anything is said. A dialog that hides the page behind it leaves out whatever
 * has `aria-live`, so this is heard from an open sheet too.
 */
import { announced } from '../../lib/announce';
</script>

<template>
  <p aria-live="polite" class="sr-only" data-slot="announcer">
    {{ announced }}
  </p>
</template>
