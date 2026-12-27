<script setup lang="ts">
/* A screen that prints an amount itself, so hiding amounts never reaches it. */
defineProps<{ account: { name: string; balance: string } }>();
</script>

<template>
  <p>{{ account.name }}: {{ account.balance }}</p>
</template>
