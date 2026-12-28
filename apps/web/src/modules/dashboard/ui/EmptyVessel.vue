<script setup lang="ts">
/** The same glass before there is a plan to fill it with: what will go in stands on its bottom. */
import type { Component } from 'vue';
import { bodyPath, levelY } from './vessel-geometry';

defineProps<{ icons: readonly Component[] }>();
</script>

<template>
  <div aria-hidden="true" class="empty-vessel">
    <svg viewBox="0 0 100 246" preserveAspectRatio="none">
      <path :d="bodyPath(0, 1)" class="empty-body" />
      <ellipse cx="50" :cy="levelY(1)" rx="50" ry="11" class="empty-edge" />
      <path
        :d="`M0 ${levelY(1)}V${levelY(0)}A50 11 0 0 0 100 ${levelY(0)}V${levelY(1)}`"
        class="empty-edge"
      />
    </svg>
    <span class="empty-icons">
      <span v-for="(icon, i) in icons" :key="i"><component :is="icon" /></span>
    </span>
  </div>
</template>

<style scoped>
.empty-vessel {
  position: relative;
  width: 190px;
  height: 210px;
  margin-inline: auto;
}
.empty-vessel > svg {
  position: absolute;
  inset: 0 16px;
  width: calc(100% - 32px);
  height: 100%;
  overflow: visible;
}
.empty-body {
  fill: var(--mm-glass-line);
  opacity: 0.1;
}
.empty-edge {
  fill: none;
  stroke: var(--mm-glass-line);
  stroke-width: 1.6;
  vector-effect: non-scaling-stroke;
}
.empty-icons {
  position: absolute;
  inset-inline: 0;
  bottom: 28px;
  display: flex;
  justify-content: center;
  gap: 2px;
}
.empty-icons > span {
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  border-radius: 13px;
  color: var(--mm-accent-fg);
  background: var(--mm-charges);
  rotate: -9deg;
}
.empty-icons > span:nth-child(2) {
  rotate: 5deg;
  margin-bottom: -4px;
}
.empty-icons > span:nth-child(3) {
  rotate: 14deg;
}
.empty-icons :deep(svg) {
  width: 20px;
  height: 20px;
}
</style>
