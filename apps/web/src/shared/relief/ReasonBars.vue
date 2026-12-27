<script setup lang="ts">
/**
 * Why the money changed: a line for each reason, and a bar from one common
 * zero, to the right for more and to the left for less. Both bars are on one
 * scale, linear, and its ends are written under them, so half the money is
 * half the bar and two equal and opposite reasons mirror each other
 * (docs/design/direction.md, «Почему изменилось»). A reason past the end of
 * the scale runs up to it and is torn off there; its amount says how much.
 */
import { onMounted, ref } from 'vue';
import type { ReliefTint } from './layout';

const props = defineProps<{
  reasons: readonly {
    id: string;
    label: string;
    /** -1..1 of the scale, for drawing only (ADR 0001). */
    at: number;
    tint: ReliefTint;
  }[];
  /** The ends of the scale and its middle, written out. */
  scale: { less: string; zero: string; more: string };
  /** Amounts are hidden: the track stays and neither the bars nor the ends say anything. */
  masked?: boolean;
  /** The month was closed a moment ago: the bars come out of zero to their values. */
  arrive?: boolean;
}>();
defineSlots<{ amount: (of: { id: string }) => unknown }>();

const out = ref(!props.arrive);
onMounted(() => {
  if (!out.value) requestAnimationFrame(() => requestAnimationFrame(() => (out.value = true)));
});
const reach = (at: number) => (out.value ? Math.max(-1, Math.min(1, at)) / 2 : 0);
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
            v-if="!masked"
            class="reason-bar"
            data-slot="reason-bar"
            :style="{
              backgroundColor: `oklch(${r.tint.l} ${r.tint.c} ${r.tint.h})`,
              transform: `scaleX(${reach(r.at)})`,
            }"
          />
          <span
            v-if="!masked && Math.abs(r.at) > 1"
            data-slot="reason-torn"
            class="reason-torn"
            :class="r.at > 0 ? 'right-2' : 'left-2'"
          />
          <span class="absolute -inset-y-0.5 left-1/2 w-px -translate-x-1/2 bg-foreground/60" />
        </div>
      </div>
    </dl>
    <div
      aria-hidden="true"
      class="grid grid-cols-[1fr_auto_1fr] text-[min(var(--text-xs),5.5vw)] leading-none whitespace-nowrap text-muted-foreground tabular-nums"
    >
      <template v-if="!masked">
        <span>{{ scale.less }}</span>
        <span class="text-center">{{ scale.zero }}</span>
        <span class="text-right">{{ scale.more }}</span>
      </template>
      <span v-else>&nbsp;</span>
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
  transition: transform 260ms cubic-bezier(0.23, 1, 0.32, 1);
}
/* Two cuts through the bar, the sign of a broken axis. */
.reason-torn {
  position: absolute;
  inset-block: -3px;
  width: 8px;
  background: linear-gradient(
    105deg,
    transparent 1px,
    var(--background) 1px 3px,
    transparent 3px 5px,
    var(--background) 5px 7px,
    transparent 7px
  );
}
@media (prefers-reduced-motion: reduce) {
  .reason-bar {
    transition: none;
  }
}
</style>
