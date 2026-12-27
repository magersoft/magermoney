<script setup lang="ts">
/**
 * The stage a body stands on: the flat drawing at once, the lit one as soon as
 * it can be had (docs/design/direction.md, «Вал»).
 *
 * Everything here is decoration as far as a screen reader is concerned: the
 * stage is hidden from it whole, and whatever it shows, a caption in its slot
 * included, is also written beside it by the screen that put it there. Picking a disc is an extra
 * for a finger; the screen owns the real control.
 *
 * The scene is fetched when the stage is on screen and the page has nothing
 * better to do. No WebGL, no network, data saving, a lost context: the drawing
 * stays or comes back, in the same place and from the same numbers.
 *
 * One per screen: the app has a single engine (`loan.ts`), and a second stage
 * would take it from the first.
 */
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue';
import {
  useDocumentVisibility,
  useElementSize,
  useIntersectionObserver,
  usePreferredReducedMotion,
} from '@vueuse/core';
import { useDark } from '@/shared/theme';
import type { ShaftEngine, ShaftMove } from './engine';
import { discAt, maskBody, placeDiscs, stageBox, type ShaftBody, type ShaftTint } from './layout';
import { borrowEngine, canDrawScene, returnEngine, type EngineHolder } from './loan';
import { claimFirstLook } from './first-look';

const props = withDefaults(
  defineProps<{
    body: ShaftBody;
    /** The disc being read; the others step back. */
    active?: string | null;
    /** Amounts are hidden: draw every disc alike, so the picture tells nothing. */
    masked?: boolean;
    /** The month is being closed right now: what came after the mark is pressed on as the stage opens. */
    press?: boolean;
    /** What the stage stands on, when it is not the page: a panel, and whether its colour is deep. */
    panel?: { tint: ShaftTint; deep: boolean } | null;
    /** Px kept clear at both ends. */
    gutter?: number;
  }>(),
  { active: null, masked: false, press: false, panel: null, gutter: 16 },
);
const emit = defineEmits<{ pick: [id: string | null] }>();

const host = useTemplateRef<HTMLElement>('host');
const { width, height } = useElementSize(host);
const dark = useDark();
const motion = usePreferredReducedMotion();
const visibility = useDocumentVisibility();
const onScreen = ref(false);
useIntersectionObserver(host, ([entry]) => (onScreen.value = entry?.isIntersecting ?? false));

const shown = computed(() => (props.masked ? maskBody(props.body) : props.body));
const placed = computed(() => placeDiscs(shown.value, props.active));
const box = computed(() => stageBox(width.value, height.value, props.gutter));
const still = computed(() => motion.value === 'reduce');
const lightsOut = computed(() => (props.panel ? props.panel.deep : dark.value));

/** `scene` once the engine has drawn its first frame here. */
const state = ref<'drawing' | 'scene'>('drawing');
/**
 * The drawing keeps the pressed disc back while the scene may still come and
 * press it on; `play` lets the drawing do it by itself.
 */
const press = ref<'none' | 'waiting' | 'play'>(props.press ? 'waiting' : 'none');
/** How long the month being pressed on waits for the scene before the drawing goes ahead. */
const PRESS_PATIENCE = 1200;

/** The page's own two colours, as the canvas needs them (`--mm-bg` in tokens.css). */
const PAGE = { light: { l: 0.945, c: 0.012, h: 265 }, dark: { l: 0.3, c: 0.02, h: 285 } };

let engine: ShaftEngine | null = null;
let left = false;
let patience: ReturnType<typeof setTimeout> | undefined;
let idle: number | undefined;

const holder: EngineHolder = { onTaken: () => drop() };

function frame() {
  return {
    discs: placed.value,
    ...box.value,
    look: {
      dark: lightsOut.value,
      ground: props.panel?.tint ?? (dark.value ? PAGE.dark : PAGE.light),
      spill: dark.value && !props.panel,
      steel: lightsOut.value ? { l: 0.66, c: 0.012, h: 265 } : { l: 0.8, c: 0.01, h: 265 },
      glow: { l: 0.62, c: 0.17, h: 262 },
    },
  };
}

function show(move: ShaftMove) {
  engine?.show(frame(), still.value ? { kind: 'rest' } : move);
}

function fit() {
  if (width.value > 0 && height.value > 0)
    engine?.resize(width.value, height.value, window.devicePixelRatio);
}

/** Back to the drawing; the engine is lost, or someone else's now. */
function drop() {
  state.value = 'drawing';
  if (!engine) return;
  engine.onLost = null;
  engine.onRestored = null;
  engine.canvas.remove();
  engine = null;
}

function opening(): ShaftMove {
  if (press.value === 'waiting') return { kind: 'arrive', press: true };
  if (!claimFirstLook()) return { kind: 'rest' };
  return props.body.kind === 'change' ? { kind: 'arrive', press: false } : { kind: 'inspect' };
}

async function light() {
  if (engine || left || !host.value) return;
  const ready = await borrowEngine(holder);
  if (left || !ready || !host.value) {
    if (press.value === 'waiting' && !left) press.value = 'play';
    return;
  }
  engine = ready;
  engine.onLost = () => (state.value = 'drawing');
  engine.onRestored = () => {
    fit();
    show({ kind: 'rest' });
    state.value = 'scene';
  };
  host.value.append(engine.canvas);
  fit();
  const move = opening();
  show({ kind: 'rest' });
  if (move.kind !== 'rest') show(move);
  /* Drawn before the swap, so the drawing never gives way to an empty canvas. */
  engine.draw();
  engine.setAwake(onScreen.value && visibility.value === 'visible');
  clearTimeout(patience);
  press.value = 'none';
  state.value = 'scene';
}

/** Once the page has painted and gone quiet: the amounts come first. */
function whenIdle(run: () => void) {
  if (typeof requestIdleCallback === 'function') idle = requestIdleCallback(run, { timeout: 1500 });
  else idle = window.setTimeout(run, 200);
}
function cancelIdle() {
  if (idle === undefined) return;
  if (typeof cancelIdleCallback === 'function') cancelIdleCallback(idle);
  else clearTimeout(idle);
}

onMounted(() => {
  if (press.value !== 'waiting') return;
  if (!canDrawScene()) press.value = 'play';
  else patience = setTimeout(() => (press.value = 'play'), PRESS_PATIENCE);
});
watch(
  () => onScreen.value && width.value > 0,
  (ready) => {
    if (ready && !engine && canDrawScene()) whenIdle(() => void light());
  },
);
watch([onScreen, visibility], () =>
  engine?.setAwake(onScreen.value && visibility.value === 'visible'),
);
watch([width, height], () => {
  if (!engine || width.value === 0) return;
  fit();
  show({ kind: 'rest' });
});
watch([placed, lightsOut, () => props.panel], () => show({ kind: 'settle' }));

onBeforeUnmount(() => {
  left = true;
  clearTimeout(patience);
  cancelIdle();
  returnEngine(holder);
  engine = null;
});

function at(event: PointerEvent | MouseEvent) {
  const edge = host.value!.getBoundingClientRect();
  return { x: event.clientX - edge.left, y: event.clientY - edge.top };
}
function follow(event: PointerEvent) {
  if (!still.value) engine?.point(at(event));
}
function leave() {
  if (!still.value) engine?.point(null);
}

const across = (at: number) => box.value.from + at * (box.value.to - box.value.from);

/** The drawing's own placing, in px, off the same numbers the engine gets. */
const flat = computed(() => {
  const { from, to, radius } = box.value;
  return placed.value.map((d) => ({
    disc: d,
    style: {
      left: `${from + d.from * (to - from)}px`,
      width: `${(d.to - d.from) * (to - from)}px`,
      height: `${2 * radius * d.radius}px`,
      '--shaft-l': `${d.tint.l}`,
      '--shaft-c': `${d.tint.c}`,
      '--shaft-h': `${d.tint.h}`,
    },
  }));
});
</script>

<template>
  <div
    ref="host"
    aria-hidden="true"
    data-slot="shaft-stage"
    class="shaft-stage"
    :data-state="state"
    :data-ground="lightsOut ? 'deep' : 'pale'"
    :data-body="props.body.kind"
    @pointermove="follow"
    @pointerleave="leave"
    @click="emit('pick', discAt(at($event).x, placed, box))"
  >
    <div v-if="width > 0" class="shaft-drawing">
      <span
        class="shaft-rod"
        :style="{
          left: `${box.from - box.radius * 0.16}px`,
          width: `${box.to - box.from + box.radius * 0.32}px`,
          height: `${box.radius * 0.2}px`,
        }"
      />
      <span
        v-for="d in flat"
        :key="d.disc.id"
        class="shaft-disc"
        :data-disc="d.disc.id"
        :data-lit="d.disc.lit || undefined"
        :data-knurled="d.disc.knurled || undefined"
        :data-press="d.disc.arrives && press !== 'none' ? press : undefined"
        :style="d.style"
      />
    </div>
    <!-- For a mark's caption: `x` turns a place on the body into px on the stage. -->
    <slot v-if="width > 0" :x="across" />
  </div>
</template>

<style scoped>
.shaft-stage {
  position: relative;
  overflow: clip;
  touch-action: pan-y;
}
.shaft-stage :deep(canvas) {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.shaft-drawing,
.shaft-stage :deep(canvas) {
  mask-image: var(--shaft-mask, none);
}
/* A body read by its length comes in from beyond the edge; in the middle of a wide window it fades in. */
@media (min-width: 48rem) {
  .shaft-stage[data-body='change'] {
    --shaft-mask: linear-gradient(to right, transparent, black 9rem);
  }
}
.shaft-drawing {
  position: absolute;
  inset: 0;
}
/* The first frame is drawn before the state changes, so the swap needs no fade to hide it. */
.shaft-stage[data-state='scene'] .shaft-drawing,
.shaft-stage[data-state='drawing'] :deep(canvas) {
  visibility: hidden;
}

/* The same turned metal, seen flat: the lamp's band across the top, the table's light below. */
.shaft-rod,
.shaft-disc {
  position: absolute;
  top: 48%;
  translate: 0 -50%;
}
.shaft-rod {
  border-radius: 999px;
  background: linear-gradient(
    oklch(0.72 0.012 265),
    oklch(0.94 0.004 265) 30%,
    oklch(0.55 0.012 265)
  );
}
.shaft-disc {
  border-radius: 3px;
  background: linear-gradient(
    oklch(calc(var(--shaft-l) + 0.06) var(--shaft-c) var(--shaft-h)),
    oklch(calc(var(--shaft-l) + 0.3) calc(var(--shaft-c) * 0.45) var(--shaft-h)) 14%,
    oklch(var(--shaft-l) var(--shaft-c) var(--shaft-h)) 34%,
    oklch(calc(var(--shaft-l) - 0.09) calc(var(--shaft-c) * 0.9) var(--shaft-h)) 84%,
    oklch(calc(var(--shaft-l) - 0.02) var(--shaft-c) var(--shaft-h))
  );
}
.shaft-disc[data-knurled]::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  /* The teeth of a coin's edge, the mark crypto carries in the scene as well. */
  background: repeating-linear-gradient(rgb(0 0 0 / 0.22) 0 1px, transparent 1px 4px);
}
.shaft-disc:not([data-lit]) {
  opacity: 0.32;
}
.shaft-disc[data-press='waiting'] {
  visibility: hidden;
}
.shaft-disc[data-press='play'] {
  animation: shaft-press 700ms cubic-bezier(0.25, 1, 0.5, 1) both;
}
@keyframes shaft-press {
  from {
    transform: translateX(60vw);
  }
}
@media (prefers-reduced-motion: reduce) {
  .shaft-disc[data-press='play'] {
    animation: none;
  }
}
</style>
