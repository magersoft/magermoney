<script setup lang="ts">
/**
 * Why the money changed: a line for each reason, and a bar from one common
 * zero, to the right for more and to the left for less. Both bars are on one
 * scale, linear, and its ends are written under them, so half the money is
 * half the bar and two equal and opposite reasons mirror each other
 * (docs/design/direction.md, «Почему изменилось»).
 */
import type { ReliefTint } from './layout';

defineProps<{
  reasons: readonly {
    id: string;
    label: string;
    /** -1..1 of the scale, for drawing only (ADR 0001). */
    at: number;
    tint: ReliefTint;
  }[];
  /** The ends of the scale and its middle, written out. */
  scale: { less: string; zero: string; more: string };
}>();
defineSlots<{ amount: (of: { id: string }) => unknown }>();
</script>

<template>
  <div class="flex flex-col gap-1.5" data-slot="reason-bars">
    <dl class="flex flex-col gap-1.5">
      <div v-for="r in reasons" :key="r.id" :data-testid="`reason-${r.id}`">
        <div class="flex flex-wrap items-baseline justify-between gap-x-3">
          <dt class="text-sm">
            {{ r.label }}
          </dt>
          <dd class="ms-auto text-base font-medium">
            <slot :id="r.id" name="amount" />
          </dd>
        </div>
        <div aria-hidden="true" class="relative h-2.5 rounded-[3px] bg-foreground/7">
          <span
            class="reason-bar"
            data-slot="reason-bar"
            :style="{
              backgroundColor: `oklch(${r.tint.l} ${r.tint.c} ${r.tint.h})`,
              transform: `scaleX(${r.at / 2})`,
            }"
          />
          <span class="absolute -inset-y-0.5 left-1/2 w-px -translate-x-1/2 bg-foreground/60" />
        </div>
      </div>
    </dl>
    <div
      aria-hidden="true"
      class="grid grid-cols-3 text-xs leading-none text-muted-foreground tabular-nums"
    >
      <span>{{ scale.less }}</span>
      <span class="text-center">{{ scale.zero }}</span>
      <span class="text-right">{{ scale.more }}</span>
    </div>
  </div>
</template>

<style scoped>
/* As long as the whole track and hung from its middle, so the scale alone says how far it goes. */
.reason-bar {
  position: absolute;
  inset-block: 0;
  left: 50%;
  width: 100%;
  transform-origin: left;
  transition: transform 220ms cubic-bezier(0.23, 1, 0.32, 1);
}
@media (prefers-reduced-motion: reduce) {
  .reason-bar {
    transition: none;
  }
}
</style>
