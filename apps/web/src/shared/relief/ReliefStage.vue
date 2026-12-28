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
 * Hiding the amounts happens in one place, `shown`: the picture, its scale,
 * its years and what the slider says all come out of the same body, and that
 * body is replaced before the next frame is drawn, not faded into.
 *
 * One per screen: the app has a single engine (`loan.ts`), and a second stage
 * would take it from the first.
 */
import {
  computed,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  ref,
  useTemplateRef,
  watch,
} from 'vue';
import {
  useDocumentVisibility,
  useElementSize,
  useEventListener,
  useIntersectionObserver,
  usePreferredReducedMotion,
} from '@vueuse/core';
import { amountsHidden, CURRENCY_FILLS } from '@magermoney/ui';
import { useDark } from '@/shared/theme';
import type { ReliefEngine, ReliefMove } from './engine';
import {
  groundRuns,
  maskRelief,
  monthAt,
  outline,
  REST,
  placeLayers,
  reliefBox,
  spreadMonths,
  wallEnds,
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
    /** The picture of one month, not a way to choose another. */
    fixed?: boolean;
    /** The month being read was closed a moment ago: it comes up into its place, once. */
    rise?: boolean;
    /** What the ends of the scale are, written out. */
    ends: { top: string; bottom: string };
    /** An amount the months are measured against, drawn as a line across them and named on it. */
    level?: { value: number; label: string } | null;
    /** Names along the foot, by month. */
    ticks?: readonly { month: number; label: string }[];
    /** What the slider is called, and what it says of the month being read. */
    label?: string;
    says?: string;
  }>(),
  {
    reading: null,
    only: null,
    fixed: false,
    rise: false,
    level: null,
    ticks: () => [],
    label: undefined,
    says: undefined,
  },
);
const emit = defineEmits<{ read: [month: number] }>();

const stage = useTemplateRef<HTMLElement>('stage');
const host = useTemplateRef<HTMLElement>('host');
const slider = useTemplateRef<HTMLInputElement>('slider');
const { width, height } = useElementSize(host);
const dark = useDark();
const motion = usePreferredReducedMotion();
const visibility = useDocumentVisibility();
const onScreen = ref(false);
/* The last word counts: a stage that left and came back within a frame is reported in one go. */
useIntersectionObserver(
  host,
  (entries) => (onScreen.value = entries.at(-1)?.isIntersecting ?? false),
);

/** Amounts are hidden: every month alike, so neither picture is ever handed a number. */
const masked = computed(amountsHidden);
const shown = computed(() => (masked.value ? maskRelief(props.body) : props.body));
const only = computed(() => (masked.value ? null : props.only));
const focus = computed(() => (masked.value ? null : props.reading));
/* The labels grow with the reader's text, up to twice; the stage does not, so they take room from it. */
// Text can grow without resizing the host. Measure even while the ticks are masked.
const sample = useTemplateRef<HTMLElement>('sample');
const { width: em, height: lineHeight } = useElementSize(sample);
const line = computed(() => Math.max(14, Math.ceil(lineHeight.value)));
// Apply the new text size and the new set of ticks together. Otherwise the
// larger text can be painted in the old, denser row for one frame.
const labelStyle = computed(() => ({
  fontSize: `${em.value || 12}px`,
  lineHeight: `${line.value}px`,
}));
const box = computed(() => reliefBox(width.value, height.value, shown.value, 16, line.value));
const count = computed(() => shown.value.months.length);
const now = computed(() => count.value - 1);
const layers = computed(() =>
  placeLayers(shown.value, box.value, only.value).map((l) => ({
    ...l,
    tint: props.tint(l.code),
  })),
);
/* One colour alone has nothing it could be taken for, whatever the card is painted. */
const palette = computed(() =>
  new Set(layers.value.map((l) => l.code)).size > 1
    ? [...Object.keys(CURRENCY_FILLS), REST, null].map(props.tint)
    : [],
);
const january = (month: number) => shown.value.months[month]?.january === true;
const echo = computed(() => (only.value ? outline(shown.value, box.value.perUnit) : null));
const still = computed(() => motion.value === 'reduce');

/** `scene` once the engine has drawn its first frame here. */
const state = ref<'drawing' | 'scene'>('drawing');

/** The page's own two colours, as the canvas needs them (`--mm-bg` in tokens.css). */
const PAGE = { light: { l: 0.945, c: 0.012, h: 265 }, dark: { l: 0.3, c: 0.02, h: 285 } };

let engine: ReliefEngine | null = null;
let left = false;
/** Out of the document, alive: the lock is shut, and the picture is nobody's to see (`App.vue`). */
let away = false;
let idle: number | undefined;
const holder: EngineHolder = { onTaken: () => drop() };

/*
 * The month that rises is kept off the drawing until the scene can raise it,
 * or it would stand there, vanish and come up again. A scene that is late is
 * not waited for: the month simply stands.
 */
const waiting = ref(props.rise && !still.value && canDrawScene());
const patience = waiting.value ? window.setTimeout(() => (waiting.value = false), 1200) : undefined;

function show(move: ReliefMove) {
  engine?.show(
    {
      count: count.value,
      layers: layers.value,
      echo: echo.value,
      box: box.value,
      january,
      focus: focus.value,
      tall: shown.value.limit * box.value.perUnit,
      look: { dark: dark.value, ground: dark.value ? PAGE.dark : PAGE.light },
      palette: palette.value,
    },
    still.value ? 'rest' : move,
  );
}
function fit() {
  if (width.value > 0 && height.value > 0)
    engine?.resize(width.value, height.value, window.devicePixelRatio);
}

/** Straight onto the canvas, without waiting for a frame that may be a long way off. */
function paint() {
  if (!away) engine?.draw();
}
function tend() {
  engine?.setAwake(!away && onScreen.value && visibility.value === 'visible');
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
  /* Drawn before the swap, so the drawing never gives way to an empty canvas. */
  engine.onRestored = () => {
    fit();
    show('enter');
    paint();
    state.value = 'scene';
  };
  host.value.append(engine.canvas);
  /* Taken away while no stage had it: the drawing stays until the browser gives it back. */
  if (engine.lost) {
    waiting.value = false;
    tend();
    return;
  }
  fit();
  if (waiting.value && !masked.value) show('rise');
  else if (!masked.value && !props.fixed && props.reading === null && claimFirstLook())
    show('arrive');
  else show('enter');
  waiting.value = false;
  paint();
  tend();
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
watch([onScreen, visibility], tend);
/* A canvas of another size is an empty one until it is drawn. */
watch([width, height, line], ([w, h], [previousWidth, previousHeight]) => {
  if (!engine || width.value === 0) return;
  if (w !== previousWidth || h !== previousHeight) fit();
  show('rest');
  paint();
});
/* Turned on while something is still on its way: it is where it was going. */
watch(still, (now) => {
  if (!now) return;
  show('rest');
  paint();
});
watch([layers, echo, focus, dark], () => show('settle'));
/* Hidden is hidden from the next frame on: nothing of the amounts may be seen settling. */
watch(
  masked,
  () => {
    if (!engine) return;
    engine.clear();
    show('rest');
    paint();
  },
  { flush: 'sync' },
);
/*
 * No observer is waited for: it speaks a frame later, and until then the scene
 * would go on. The canvas is left with nothing on it, and nothing that comes in
 * the meantime is put there.
 */
onDeactivated(() => {
  away = true;
  tend();
  engine?.clear();
});
onActivated(() => {
  if (!away) return;
  away = false;
  fit();
  show('rest');
  paint();
  tend();
});
onBeforeUnmount(() => {
  left = true;
  clearTimeout(patience);
  cancelIdle();
  returnEngine(holder);
  engine = null;
});

/*
 * A finger that only passes on its way down the page reads nothing. It has to
 * go along the months first, by more than it slips in a tap and by more than it
 * went up or down; and if the browser takes it for a scroll after all, the
 * month that was there before it comes back.
 */
const SLIP = 8;
let touch: { id: number; x: number; y: number; before: number; reading: boolean } | null = null;
const read = (event: PointerEvent) => {
  if (!host.value) return;
  const x = event.clientX - host.value.getBoundingClientRect().left;
  const month = monthAt(x, count.value, box.value);
  if (month !== props.reading) emit('read', month);
};
function down(event: PointerEvent) {
  if (event.button !== 0 || !event.isPrimary || masked.value || props.fixed) return;
  /* A mouse does not scroll the page by dragging, so there is nothing to wait for. */
  const reading = event.pointerType === 'mouse';
  touch = {
    id: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    before: props.reading ?? now.value,
    reading,
  };
  if (reading) read(event);
}
function move(event: PointerEvent) {
  if (event.pointerId !== touch?.id) return;
  if (!touch.reading) {
    const across = Math.abs(event.clientX - touch.x);
    const along = Math.abs(event.clientY - touch.y);
    if (Math.max(across, along) <= SLIP) return;
    if (across <= along) {
      touch = null;
      return;
    }
    touch.reading = true;
  }
  host.value?.setPointerCapture(event.pointerId);
  read(event);
}
function up(event: PointerEvent) {
  if (event.pointerId !== touch?.id) return;
  read(event);
  touch = null;
}
function taken(event: PointerEvent) {
  if (event.pointerId !== touch?.id) return;
  if (touch.reading) emit('read', touch.before);
  touch = null;
}
function key(event: KeyboardEvent) {
  if (event.key === 'Escape' && event.target === slider.value) emit('read', now.value);
}
/** For the button that goes back to now and is gone with it: the focus has to land somewhere. */
defineExpose({ focus: () => slider.value?.focus({ preventScroll: true }) });

/* Taken off with the stage, which `@event` would leave to the garbage collector: a page can outlive its visit. */
useEventListener(stage, 'pointerdown', down);
useEventListener(stage, 'pointermove', move);
useEventListener(stage, 'pointerup', up);
useEventListener(stage, 'pointercancel', taken);
useEventListener(stage, 'keydown', key);
useEventListener(stage, 'input', (event) =>
  emit('read', Number((event.target as HTMLInputElement).value)),
);

/* Exactly where the scene puts them at rest, so nothing shifts when it takes over. */
const slots = computed(() =>
  spreadMonths(count.value, box.value, focus.value ?? now.value, 1, january),
);
const runs = computed(() =>
  groundRuns(slots.value, (i) => shown.value.months[i]!.state !== 'gap', box.value),
);
const ground = computed(() => height.value - box.value.zero);
const limitY = computed(() => ground.value - shown.value.limit * box.value.perUnit);
const levelY = computed(() =>
  masked.value || !props.level ? null : ground.value - props.level.value * box.value.perUnit,
);
/* The two are written one under the other, and enlarged there may be room for one: the line's says more. */
const topFits = computed(
  () => levelY.value === null || levelY.value - limitY.value >= line.value + 2,
);
const depthY = computed(() => ground.value + shown.value.depth * box.value.perUnit);
/* Which labels there is room for is settled once, with now open, or they would come and go under the finger. */
const named = computed(() => {
  const rest = spreadMonths(count.value, box.value, now.value, 1, january);
  let end = -Infinity;
  // As wide as the longest label at this size of text and what opening a month moves it by.
  const scale = line.value / 14;
  const room = 48 * scale;
  return props.ticks.filter(({ month }) => {
    const slot = rest[month];
    if (!slot) return false;
    // A lone label can grow to the left without running into another year.
    if (count.value === 1) return true;
    const x = slot.x - slot.half;
    if (x < end + room || x > width.value - 30 * scale) return false;
    end = x;
    return true;
  });
});
const marks = computed(() =>
  named.value.map(({ month, label }) => {
    const slot = slots.value[month]!;
    const x =
      count.value === 1 ? `calc(${slot.x + slot.half}px - 100%)` : `${slot.x - slot.half}px`;
    return { x, label };
  }),
);
/* A line under the month being read: the only thing to point at where there is no month. */
const mark = computed(() => {
  const slot = focus.value === null ? undefined : slots.value[focus.value];
  if (!slot) return null;
  const half = Math.max(slot.half, 3);
  return { x: slot.x - half, scale: (half * 2) / 100 };
});

/** How far each wall goes to the right, as a part of the whole of it. */
const walls = computed(() => {
  const stands = new Set(layers.value.map((l) => l.month));
  const { lean } = box.value;
  return wallEnds(slots.value, (month) => stands.has(month), lean).map((end, i) =>
    Math.min(1, Math.max(0, (end - slots.value[i]!.x - slots.value[i]!.half) / lean.x)),
  );
});
/** How high each month stands, px. */
const tops = computed(() => {
  const heights = new Array<number>(count.value).fill(0);
  for (const l of layers.value) heights[l.month] = Math.max(heights[l.month]!, l.high);
  return heights;
});
const css = ({ l, c, h }: ReliefTint) => `oklch(${l} ${c} ${h})`;
/** The same body seen flat: near face, upper face and the shaded side, one path for each colour. */
const flat = computed(() => {
  if (state.value === 'scene') return [];
  const { x: dx, y: dy } = box.value.lean;
  const paths = new Map<
    string,
    { fill: string; near: string; up: string; side: string; quiet: boolean }
  >();
  for (const l of layers.value) {
    if (l.high - l.low < 0.2 || (waiting.value && l.month === focus.value)) continue;
    const slot = slots.value[l.month]!;
    const quiet = focus.value !== null && focus.value !== l.month;
    const key = `${l.code}|${quiet}`;
    let p = paths.get(key);
    if (!p) paths.set(key, (p = { fill: css(l.tint), near: '', up: '', side: '', quiet }));
    const a = (slot.x - slot.half).toFixed(2);
    const w = (slot.half * 2).toFixed(2);
    const b = slot.x + slot.half;
    const top = ground.value - l.high;
    const h = l.high - l.low;
    /* A side is seen where the money fell: the next month hides the rest, and between two years there is light. */
    const seen = Math.max(l.low, l.high > 0 ? (tops.value[l.month + 1] ?? 0) : l.low);
    p.near += `M${a} ${top.toFixed(2)}h${w}v${h.toFixed(2)}h-${w}z`;
    if (l.top) p.up += `M${a} ${top.toFixed(2)}h${w}l${dx} -${dy}h-${w}z`;
    const x = (dx * walls.value[l.month]!).toFixed(2);
    const y = (dy * walls.value[l.month]!).toFixed(2);
    if (l.high > seen)
      p.side += `M${b.toFixed(2)} ${top.toFixed(2)}l${x} -${y}v${(l.high - seen).toFixed(2)}l-${x} ${y}z`;
  }
  return [...paths.values()];
});
/* Now is not closed: a contour goes round its pile, and the colour stays the one in the key. */
const contour = computed(() => {
  const mine = layers.value.filter((l) => l.open && l.high - l.low >= 0.2);
  if (state.value === 'scene' || mine.length === 0 || waiting.value) return null;
  const slot = slots.value[mine[0]!.month]!;
  const top = Math.max(...mine.map((l) => l.high));
  const low = Math.min(...mine.map((l) => l.low));
  const inset = 0.75;
  return {
    x: slot.x - slot.half + inset,
    y: ground.value - top + inset,
    width: Math.max(0, slot.half * 2 - inset * 2),
    height: Math.max(0, top - low - inset * 2),
    quiet: focus.value !== null && focus.value !== mine[0]!.month,
  };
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
    ref="stage"
    data-slot="relief-stage"
    class="relief-stage"
    :data-state="state"
    :data-masked="masked || undefined"
    :data-fixed="fixed || undefined"
  >
    <input
      v-if="count > 1 && !masked && !fixed"
      ref="slider"
      type="range"
      class="relief-slider"
      min="0"
      :max="count - 1"
      step="1"
      :value="reading ?? count - 1"
      :aria-label="label"
      :aria-valuetext="says"
    />
    <div ref="host" aria-hidden="true" class="relief-host" :style="labelStyle">
      <span ref="sample" class="relief-sample" />
      <template v-if="width > 0">
        <span class="relief-line" :style="{ top: `${limitY}px` }" />
        <span
          v-for="run in runs"
          :key="run.from"
          class="relief-line relief-zero"
          :style="{ top: `${ground}px`, left: `${run.from}px`, width: `${run.to - run.from}px` }"
        />
        <svg
          v-if="state === 'drawing'"
          class="relief-drawing"
          :viewBox="`0 0 ${width} ${height}`"
          :width="width"
          :height="height"
        >
          <path v-if="shadow" :d="shadow" class="relief-echo" />
          <g v-for="(p, i) in flat" :key="`s${i}`" :opacity="p.quiet ? 0.45 : 1">
            <path v-if="p.side" :d="p.side" :fill="p.fill" class="relief-side" />
          </g>
          <g v-for="(p, i) in flat" :key="i" :opacity="p.quiet ? 0.45 : 1" :fill="p.fill">
            <path v-if="p.up" :d="p.up" class="relief-up" />
            <path :d="p.near" />
          </g>
          <rect
            v-if="contour"
            class="relief-contour"
            :x="contour.x"
            :y="contour.y"
            :width="contour.width"
            :height="contour.height"
            :opacity="contour.quiet ? 0.45 : 1"
          />
        </svg>
        <span
          v-if="mark"
          class="relief-mark"
          :style="{
            top: `${ground + 1}px`,
            transform: `translateX(${mark.x}px) scaleX(${mark.scale})`,
          }"
        />
        <template v-if="!masked">
          <span
            v-if="topFits"
            class="relief-label"
            :style="{ bottom: `${height - limitY + 2}px` }"
            >{{ ends.top }}</span
          >
          <template v-if="level && levelY !== null">
            <span class="relief-line relief-level" :style="{ top: `${levelY}px` }" />
            <span
              class="relief-label relief-level-label"
              :style="{ bottom: `${height - levelY + 2}px` }"
              >{{ level.label }}</span
            >
          </template>
          <span
            v-if="shown.depth > 0"
            class="relief-label"
            :style="{ top: `${depthY - line}px` }"
            >{{ ends.bottom }}</span
          >
          <span
            v-for="m in marks"
            :key="m.label"
            class="relief-tick"
            :style="{ transform: `translateX(${m.x})` }"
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
.relief-stage[data-masked],
.relief-stage[data-fixed] {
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
/* Over the canvas: under a month nobody wrote down it is broken, and has to be seen to be. */
.relief-zero {
  z-index: 1;
  right: auto;
  opacity: 0.5;
}
/* Over the canvas too: the months grow up to it and past it. */
.relief-level {
  z-index: 1;
  height: 0;
  border-top: 2px dashed currentcolor;
  background: none;
  opacity: 0.75;
}
.relief-sample {
  position: absolute;
  visibility: hidden;
  font-size: min(0.75rem, 24px);
  line-height: min(0.875rem, 28px);
  width: 1em;
  height: 1lh;
}
.relief-label,
.relief-tick {
  position: absolute;
  z-index: 1;
  color: var(--muted-foreground);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
/* On a plate of the page: the lower one lies on the debt it measures. */
.relief-label {
  left: 13px;
  padding-inline: 3px;
  border-radius: 4px;
  background: var(--background);
}
.relief-level-label {
  color: var(--foreground);
  font-weight: 500;
}
.relief-tick {
  left: 0;
  /* Half the 10px gutter in reliefBox, even before the next size notification. */
  bottom: 5px;
  transition: transform 180ms cubic-bezier(0.23, 1, 0.32, 1);
}
.relief-mark {
  position: absolute;
  z-index: 1;
  left: 0;
  width: 100px;
  height: 3px;
  background: var(--foreground);
  /* No transition: the month it stands under is lit at once, and it may not be seen under another. */
  transform-origin: left;
}
.relief-echo {
  fill: currentcolor;
  opacity: 0.1;
}
.relief-contour {
  fill: none;
  stroke: oklch(1 0 0 / 0.6);
  stroke-width: 1.5;
}
.relief-side {
  filter: brightness(0.55);
}
/* The same bright edge the scene has, along the top of every month. */
.relief-up {
  filter: brightness(1.45) saturate(0.6);
}
@media (prefers-reduced-motion: reduce) {
  .relief-tick {
    transition: none;
  }
}
</style>
