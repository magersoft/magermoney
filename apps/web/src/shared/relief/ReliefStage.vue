<script setup lang="ts">
/**
 * The stage the relief stands on (docs/design/direction.md, «Рельеф»): the
 * flat drawing at once, the lit one as soon as it can be had.
 *
 * Height is money on one scale from zero, and the end of the scale is written
 * on it. A finger along it, or the arrow keys, reads one month: the stage says
 * which, and the screen writes that month's amounts beside it. The picture
 * itself is hidden from a screen reader; the slider over it is not.
 *
 * The scene is fetched when the stage is on screen and the page has nothing
 * better to do. No WebGL, no network, data saving, a lost context: the drawing
 * stays or comes back, in the same place and from the same numbers.
 *
 * One per screen: the app has a single engine (`loan.ts`), and a second stage
 * would take it from the first.
 */
import { computed, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue';
import {
  useDocumentVisibility,
  useElementSize,
  useIntersectionObserver,
  usePreferredReducedMotion,
} from '@vueuse/core';
import { useDark } from '@/shared/theme';
import type { ReliefEngine, ReliefMove } from './engine';
import {
  maskRelief,
  monthAt,
  outline,
  placeLayers,
  reliefBox,
  spreadMonths,
  type ReliefBody,
  type ReliefTint,
} from './layout';
import { borrowEngine, canDrawScene, returnEngine, type EngineHolder } from './loan';
import { claimFirstLook } from './first-look';

const props = withDefaults(
  defineProps<{
    body: ReliefBody;
    tint: (code: string | null) => ReliefTint;
    /** The month being read; null lights them all. */
    reading?: number | null;
    /** One currency taken out of the pile, to stand on zero by itself. */
    only?: string | null;
    /** Amounts are hidden: every month alike, so the picture tells nothing. */
    masked?: boolean;
    /** What the ends of the scale are, written out. */
    scale: { limit: string; depth: string };
    /** Names along the foot, by month. */
    ticks?: readonly { month: number; label: string }[];
    /** What the slider is called, and what it says of the month being read. */
    label: string;
    says: string;
  }>(),
  { reading: null, only: null, masked: false, ticks: () => [] },
);
const emit = defineEmits<{ read: [month: number] }>();

const host = useTemplateRef<HTMLElement>('host');
const { width, height } = useElementSize(host);
const dark = useDark();
const motion = usePreferredReducedMotion();
const visibility = useDocumentVisibility();
const onScreen = ref(false);
useIntersectionObserver(host, ([entry]) => (onScreen.value = entry?.isIntersecting ?? false));

const shown = computed(() => (props.masked ? maskRelief(props.body) : props.body));
const only = computed(() => (props.masked ? null : props.only));
const focus = computed(() => (props.masked ? null : props.reading));
const box = computed(() => reliefBox(width.value, height.value, shown.value));
const count = computed(() => shown.value.months.length);
const layers = computed(() =>
  placeLayers(shown.value, box.value.perUnit, only.value).map((l) => ({
    ...l,
    tint: props.tint(l.code),
  })),
);
const echo = computed(() => (only.value ? outline(shown.value, box.value.perUnit) : null));
const still = computed(() => motion.value === 'reduce');

/** `scene` once the engine has drawn its first frame here. */
const state = ref<'drawing' | 'scene'>('drawing');

/** The page's own two colours, as the canvas needs them (`--mm-bg` in tokens.css). */
const PAGE = { light: { l: 0.945, c: 0.012, h: 265 }, dark: { l: 0.3, c: 0.02, h: 285 } };

let engine: ReliefEngine | null = null;
let left = false;
let idle: number | undefined;
const holder: EngineHolder = { onTaken: () => drop() };

function show(move: ReliefMove) {
  engine?.show(
    {
      count: count.value,
      layers: layers.value,
      echo: echo.value,
      box: box.value,
      focus: focus.value,
      grid: (shown.value.limit * box.value.perUnit) / 4,
      look: { dark: dark.value, ground: dark.value ? PAGE.dark : PAGE.light },
    },
    still.value ? { kind: 'rest' } : move,
  );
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

async function light() {
  if (engine || left || !host.value) return;
  const ready = await borrowEngine(holder);
  if (left || !ready || !host.value) return;
  engine = ready;
  engine.onLost = () => (state.value = 'drawing');
  engine.onRestored = () => {
    fit();
    show({ kind: 'rest' });
    state.value = 'scene';
  };
  host.value.append(engine.canvas);
  fit();
  show({ kind: 'rest' });
  if (!props.masked && props.reading === null && claimFirstLook()) show({ kind: 'arrive' });
  /* Drawn before the swap, so the drawing never gives way to an empty canvas. */
  engine.draw();
  engine.setAwake(onScreen.value && visibility.value === 'visible');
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
watch([layers, echo, focus, dark], () => show({ kind: 'settle' }));
/* Hidden is hidden from the next frame on: nothing of the amounts may be seen settling. */
watch(
  () => props.masked,
  () => {
    if (!engine) return;
    engine.clear();
    show({ kind: 'rest' });
    engine.draw();
  },
  { flush: 'sync' },
);
onBeforeUnmount(() => {
  left = true;
  cancelIdle();
  returnEngine(holder);
  engine = null;
});

/* A finger that only passes on its way down the page reads nothing: the browser takes it back. */
let held = false;
const read = (event: PointerEvent) => {
  if (props.masked || !host.value) return;
  const x = event.clientX - host.value.getBoundingClientRect().left;
  const month = monthAt(x, count.value, box.value);
  if (month !== props.reading) emit('read', month);
};
function down(event: PointerEvent) {
  if (event.button !== 0) return;
  held = true;
  if (event.pointerType === 'mouse') read(event);
}
function move(event: PointerEvent) {
  if (!held) return;
  host.value?.setPointerCapture(event.pointerId);
  read(event);
}
function up(event: PointerEvent) {
  if (held) read(event);
  held = false;
}

const slots = computed(() =>
  spreadMonths(
    count.value,
    box.value,
    focus.value ?? count.value - 1,
    focus.value === null ? 0 : 1,
  ),
);
const ground = computed(() => height.value - box.value.zero);
const limitY = computed(() => ground.value - shown.value.limit * box.value.perUnit);
const depthY = computed(() => ground.value + shown.value.depth * box.value.perUnit);
const marks = computed(() => {
  let end = -Infinity;
  return props.ticks.flatMap(({ month, label }) => {
    const slot = slots.value[month];
    if (!slot) return [];
    const x = slot.x - slot.half;
    if (x < end + 44 || x > width.value - 30) return [];
    end = x;
    return [{ x, label }];
  });
});
const gaps = computed(() =>
  props.masked
    ? []
    : props.body.months.flatMap((m, i) => (m.state === 'gap' ? [slots.value[i]!] : [])),
);

const css = ({ l, c, h }: ReliefTint) => `oklch(${l} ${c} ${h})`;
/** The same body seen flat: near face, upper face and the shaded side, one path for each colour. */
const flat = computed(() => {
  if (state.value === 'scene') return [];
  const { x: dx, y: dy } = box.value.lean;
  const paths = new Map<
    string,
    { fill: string; open: boolean; near: string; up: string; side: string; quiet: boolean }
  >();
  for (const l of layers.value) {
    if (l.high - l.low < 0.2) continue;
    const slot = slots.value[l.month]!;
    const quiet = focus.value !== null && focus.value !== l.month;
    const key = `${l.code}|${l.open}|${quiet}`;
    let p = paths.get(key);
    if (!p)
      paths.set(key, (p = { fill: css(l.tint), open: l.open, near: '', up: '', side: '', quiet }));
    const a = (slot.x - slot.half).toFixed(2);
    const w = (slot.half * 2).toFixed(2);
    const b = slot.x + slot.half;
    const top = ground.value - l.high;
    const h = l.high - l.low;
    p.near += `M${a} ${top.toFixed(2)}h${w}v${h.toFixed(2)}h-${w}z`;
    if (l.top) p.up += `M${a} ${top.toFixed(2)}h${w}l${dx} -${dy}h-${w}z`;
    p.side += `M${b.toFixed(2)} ${top.toFixed(2)}l${dx} -${dy}v${h.toFixed(2)}l-${dx} ${dy}z`;
  }
  return [...paths.values()];
});
const shadow = computed(() => {
  const heights = echo.value;
  if (!heights || state.value === 'scene') return '';
  return heights
    .map((h, i) => {
      const s = slots.value[i]!;
      return `M${s.x - s.half} ${ground.value - h}h${s.half * 2}v${h}h-${s.half * 2}z`;
    })
    .join('');
});
</script>

<template>
  <div
    data-slot="relief-stage"
    class="relief-stage"
    :data-state="state"
    :data-masked="masked || undefined"
    @pointerdown="down"
    @pointermove="move"
    @pointerup="up"
    @pointercancel="held = false"
  >
    <input
      v-if="count > 1 && !masked"
      type="range"
      class="relief-slider"
      min="0"
      :max="count - 1"
      step="1"
      :value="reading ?? count - 1"
      :aria-label="label"
      :aria-valuetext="says"
      @input="emit('read', Number(($event.target as HTMLInputElement).value))"
    />
    <div ref="host" aria-hidden="true" class="relief-host">
      <template v-if="width > 0">
        <span class="relief-line" :style="{ top: `${limitY}px` }" />
        <span class="relief-line relief-zero" :style="{ top: `${ground}px` }" />
        <svg
          v-if="state === 'drawing'"
          class="relief-drawing"
          :viewBox="`0 0 ${width} ${height}`"
          :width="width"
          :height="height"
        >
          <path v-if="shadow" :d="shadow" class="relief-echo" />
          <g v-for="(p, i) in flat" :key="`s${i}`" :opacity="p.quiet ? 0.45 : 1">
            <path :d="p.side" :fill="p.fill" class="relief-side" />
          </g>
          <g v-for="(p, i) in flat" :key="i" :opacity="p.quiet ? 0.45 : 1" :fill="p.fill">
            <path :d="p.up" class="relief-up" />
            <path :d="p.near" :fill-opacity="p.open ? 0.78 : 1" />
          </g>
        </svg>
        <span
          v-for="g in gaps"
          :key="g.x"
          class="relief-gap"
          :style="{ left: `${g.x - g.half}px`, width: `${g.half * 2}px`, top: `${ground}px` }"
        />
        <template v-if="!masked">
          <span class="relief-label" :style="{ bottom: `${height - limitY + 2}px` }">{{
            scale.limit
          }}</span>
          <span v-if="shown.depth > 0" class="relief-label" :style="{ top: `${depthY - 14}px` }">{{
            scale.depth
          }}</span>
          <span
            v-for="m in marks"
            :key="m.label"
            class="relief-tick"
            :style="{ transform: `translateX(${m.x}px)`, top: `${depthY + 5}px` }"
            >{{ m.label }}</span
          >
        </template>
      </template>
    </div>
    <slot />
  </div>
</template>

<style scoped>
.relief-stage {
  position: relative;
  touch-action: pan-y;
  user-select: none;
  -webkit-user-select: none;
  cursor: ew-resize;
}
.relief-stage[data-masked] {
  cursor: default;
}
.relief-host {
  position: absolute;
  inset: 0;
  overflow: clip;
}
.relief-host :deep(canvas) {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.relief-stage[data-state='drawing'] .relief-host :deep(canvas) {
  visibility: hidden;
}
.relief-drawing {
  position: absolute;
  inset: 0;
}
/* For the keys and a screen reader; the finger reads the stage itself. */
.relief-slider {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  opacity: 0;
  pointer-events: none;
}
.relief-slider:focus-visible + .relief-host {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
  border-radius: 12px;
}
.relief-line {
  position: absolute;
  inset-inline: 16px;
  height: 1px;
  background: currentcolor;
  opacity: 0.16;
}
.relief-zero {
  opacity: 0.4;
}
.relief-label,
.relief-tick {
  position: absolute;
  z-index: 1;
  font-size: 12px;
  line-height: 14px;
  color: var(--muted-foreground);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.relief-label {
  left: 16px;
}
.relief-tick {
  left: 0;
  transition: transform 180ms cubic-bezier(0.23, 1, 0.32, 1);
}
.relief-gap {
  position: absolute;
  z-index: 1;
  height: 0;
  margin-top: -5px;
  border-top: 2px dotted var(--muted-foreground);
}
.relief-echo {
  fill: currentcolor;
  opacity: 0.1;
}
.relief-side {
  filter: brightness(0.55);
}
.relief-up {
  filter: brightness(1.35) saturate(0.7);
}
@media (prefers-reduced-motion: reduce) {
  .relief-tick {
    transition: none;
  }
}
</style>
