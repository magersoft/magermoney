<script setup lang="ts">
/* The picture is masked, and the accessible name still says the amount. */
defineProps<{ account: { name: string; balance: string } | null }>();
</script>

<template>
  <button :aria-label="account ? `${account.name} ${account.balance}` : ''">…</button>
</template>
