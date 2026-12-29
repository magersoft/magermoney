<script setup lang="ts">
/**
 * The ring of a wait: the size of the letters it stands beside. With reduced motion it
 * stands still, and the words say the same.
 */
</script>

<template>
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="3"
    stroke-linecap="round"
    aria-hidden="true"
    data-slot="pending-ring"
    class="size-[1.15em] shrink-0 animate-spin [animation-duration:800ms] motion-reduce:animate-none"
  >
    <circle cx="12" cy="12" r="9" class="opacity-25" />
    <path d="M12 3a9 9 0 0 1 9 9" />
  </svg>
</template>
