<script setup lang="ts">
/**
 * The month's plan as a glass of money (docs/design/direction.md, «Сосуд»):
 * the bottom is zero, the rim is the whole plan, and the scale between them is
 * linear. What is left of the plan stands in it on the charges still ahead.
 *
 * Nothing is written on the glass. Each layer is named beside it, on a line
 * that leads to its height, so a word is read at any level; with large letters
 * or on a narrow screen the names are a list under the glass. Which of the two
 * is settled by the width in letters, in CSS, so neither ever flashes.
 *
 * The flat drawing is there at once; the lit one (`../scene`) takes its place
 * when it can be had, in the same pixels.
 *
 * The picture is hidden from a screen reader: the list says all it shows.
 */
import { computed, useTemplateRef } from 'vue';
import { useVesselWords } from './vessel-words';
import { useElementSize } from '@vueuse/core';
import { AmountLockup, type AmountLocale } from '@magermoney/ui';
import { wholeLockup } from '@/shared/money/whole';
import type { VesselLabel, VesselView } from '../application/vessel';
import { useVesselScene } from './use-vessel-scene';
import { formatNearDay, type DateLocale } from '@/shared/dates/format';
import { arcPath, bodyPath, levelY, placeLabels } from './vessel-geometry';

const { view } = defineProps<{ view: VesselView }>();
defineEmits<{ charges: [] }>();

const { t, locale } = useVesselWords();
const amountLocale = computed(() => locale.value as AmountLocale);

/** What each state fills the glass with. */
const WATER = {
  ok: 'ok',
  near: 'near',
  tight: 'near',
  over: 'over',
  short: 'over',
  plan: 'plan',
  hidden: 'none',
} as const;
const water = computed(() => `var(--mm-water-${WATER[view.state]})`);

const glass = useTemplateRef<HTMLElement>('glass');
const { lit, empty } = useVesselScene(glass, () => ({
  level: view.level,
  charges: view.charges,
  water: `--mm-water-${WATER[view.state]}`,
  ahead: '--mm-charges',
}));
const TINT: Record<VesselLabel['id'], string | null> = {
  plan: 'var(--mm-glass-line)',
  gone: 'var(--mm-outflow)',
  today: 'var(--mm-ink)',
  free: null,
  onHand: null,
  /* Of the empty glass over the liquid, so not in the colour of the liquid. */
  left: 'var(--mm-glass-line)',
  charges: 'var(--mm-charges)',
};
/** Hidden, spent and ahead have no colour either: there is one liquid. */
const tint = (id: VesselLabel['id']) =>
  (view.state === 'hidden' ? TINT.plan : TINT[id]) ?? water.value;

/* The size of the letters: read at once for the first frame, then watched. */
const sample = useTemplateRef<HTMLElement>('sample');
const { width: measured } = useElementSize(sample);
const first = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
const rem = computed(() => measured.value || first);

/** The day the pace is for has a line of its own, unless it is today. */
const lines = (id: VesselLabel['id']): 1 | 2 =>
  id === 'plan' || (id === 'today' && !view.paceOn) ? 1 : 2;
const nameOf = (id: VesselLabel['id']) =>
  id === 'today' && view.paceOn
    ? t('dashboard.vessel.todayOn', {
        date: formatNearDay(view.paceOn, locale.value as DateLocale),
      })
    : t(`dashboard.vessel.${id}`);
const labels = computed(() => {
  const rows = [...view.labels]
    .sort((a, b) => b.at - a.at)
    .map((l) => ({ ...l, lines: lines(l.id) }));
  const places = placeLabels(rows, rem.value);
  return rows.map((l, i) => ({ ...l, ...places[i]!, y: levelY(l.at), tint: tint(l.id) }));
});
/** What the names take over the height of the glass, with larger letters: the figure stands lower by it. */
const over = computed(() => Math.max(0, -(labels.value[0]?.top ?? 0)));
const low = computed(() => Math.min(view.charges, view.level));
</script>

<template>
  <div class="vessel" data-testid="vessel" :data-state="view.state">
    <div class="vessel-figure" :style="{ '--labels-over': `${over}px` }">
      <div ref="glass" class="vessel-glass" aria-hidden="true" :data-lit="lit || undefined">
        <span ref="sample" class="vessel-sample" />
        <svg v-if="!lit" class="vessel-drawing" viewBox="0 0 100 246" preserveAspectRatio="none">
          <path :d="bodyPath(0, 1)" class="vessel-body" />
          <template v-if="view.level > 0 && !empty">
            <path :d="bodyPath(low, view.level)" :style="{ fill: water }" />
            <template v-if="low > 0">
              <path :d="bodyPath(0, low)" class="vessel-charges" />
              <path :d="arcPath(low)" class="vessel-line vessel-shine" />
            </template>
            <ellipse cx="50" :cy="levelY(view.level)" rx="50" ry="11" :style="{ fill: water }" />
            <ellipse
              cx="50"
              :cy="levelY(view.level)"
              rx="50"
              ry="11"
              class="vessel-line vessel-surface"
            />
          </template>
          <ellipse cx="50" :cy="levelY(1)" rx="50" ry="11" class="vessel-line vessel-edge" />
          <path
            :d="`M0 ${levelY(1)}V${levelY(0)}A50 11 0 0 0 100 ${levelY(0)}V${levelY(1)}`"
            class="vessel-line vessel-edge"
          />
        </svg>
        <!-- Over the liquid, whichever of the two draws it. -->
        <svg class="vessel-drawing" viewBox="0 0 100 246" preserveAspectRatio="none">
          <template v-if="view.gap">
            <defs>
              <pattern
                id="vessel-hatch"
                width="6"
                height="8"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
              >
                <rect width="2.6" height="8" class="vessel-over" />
              </pattern>
            </defs>
            <path
              :d="bodyPath(view.level, Math.max(view.level, view.charges))"
              fill="url(#vessel-hatch)"
            />
            <path :d="arcPath(view.charges)" class="vessel-line vessel-over-line" />
          </template>
          <template v-if="view.today !== null">
            <path :d="arcPath(view.today)" class="vessel-line vessel-today-edge" />
            <path :d="arcPath(view.today)" class="vessel-line vessel-today" />
          </template>
        </svg>
        <!-- From the wall of the glass to the name. -->
        <svg class="vessel-leads" viewBox="0 0 32 246">
          <g v-for="l in labels" :key="l.id">
            <path
              :d="`M4 ${l.y}H10L20 ${l.middle}H26`"
              class="vessel-lead"
              :class="l.id === 'today' && 'vessel-lead-today'"
              :style="{ stroke: l.tint }"
            />
            <circle cx="4" :cy="l.y" r="3" :style="{ fill: l.tint }" />
          </g>
        </svg>
      </div>

      <ul class="vessel-labels" :class="view.kind === 'fact' && 'vessel-labels-fact'">
        <li
          v-for="l in labels"
          :key="l.id"
          class="vessel-label text-sm"
          :class="{
            'vessel-label-one': l.lines === 1,
            'vessel-label-day': l.id === 'today' && l.lines === 2,
          }"
          :style="{ '--label-top': `${l.top}px` }"
          :data-testid="`vessel-${l.id}`"
        >
          <span
            aria-hidden="true"
            class="vessel-swatch"
            :class="l.id === 'today' && 'vessel-swatch-today'"
            :style="{ '--swatch': l.tint }"
          />
          <button
            v-if="l.id === 'charges'"
            type="button"
            class="vessel-name vessel-jump rounded-xs underline decoration-dotted underline-offset-4 outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
            @click="$emit('charges')"
          >
            {{ t('dashboard.vessel.charges') }}
          </button>
          <span
            v-else
            class="vessel-name"
            :class="(l.id === 'plan' || l.id === 'today') && 'text-muted-foreground'"
            >{{ nameOf(l.id) }}</span
          >
          <AmountLockup
            v-if="l.amount"
            class="vessel-amount"
            :variant="l.id === 'gone' ? 'out' : 'balance'"
            v-bind="wholeLockup(l.amount)"
            :locale="amountLocale"
          />
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.vessel {
  container-type: inline-size;
}
.vessel-glass {
  position: relative;
  width: min(100%, 200px);
  height: 246px;
  margin-inline: auto;
}
.vessel-sample {
  position: absolute;
  visibility: hidden;
  width: 1rem;
}
.vessel-drawing {
  position: absolute;
  top: 0;
  left: 16px;
  width: calc(100% - 32px);
  height: 246px;
  overflow: visible;
}
.vessel-glass :deep(canvas) {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.vessel-glass:not([data-lit]) :deep(canvas) {
  visibility: hidden;
}
.vessel-line {
  fill: none;
  vector-effect: non-scaling-stroke;
}
.vessel-body {
  fill: var(--mm-glass-line);
  opacity: 0.1;
}
.vessel-edge {
  stroke: var(--mm-glass-line);
  stroke-width: 1.6;
}
.vessel-charges {
  fill: var(--mm-charges);
}
.vessel-shine {
  stroke: white;
  stroke-opacity: 0.5;
}
.vessel-surface {
  fill: white;
  fill-opacity: 0.28;
  stroke: white;
  stroke-opacity: 0.6;
}
.vessel-over {
  fill: var(--mm-over);
}
.vessel-over-line {
  stroke: var(--mm-over);
  stroke-width: 2.2;
}
/* White on a dark edge: seen on the liquid, on the glass and on both cards. */
.vessel-today,
.vessel-today-edge {
  stroke-dasharray: 7 6;
  stroke-linecap: round;
}
.vessel-today {
  stroke: white;
  stroke-width: 2.2;
}
.vessel-today-edge {
  stroke: var(--mm-state-fg);
  stroke-opacity: 0.6;
  stroke-width: 4.4;
}
.vessel-leads {
  display: none;
}
.vessel-lead {
  fill: none;
  stroke-width: 1.6;
  stroke-linejoin: round;
}
.vessel-lead-today {
  stroke-dasharray: 3 3;
}

.vessel-labels {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin-top: 0.75rem;
}
/* Room for all five lines of a fact, so hiding the amounts, or a state with fewer, moves nothing below. */
.vessel-labels-fact {
  min-height: calc(44px + 4 * 1.375rem + 4 * 0.5rem);
}
.vessel-label {
  display: flex;
  min-height: 1.375rem;
  flex-wrap: wrap;
  align-items: center;
  column-gap: 0.5rem;
  position: relative;
  padding-inline-start: 20px;
}
/* Beside the first line of the name, however many it takes. */
.vessel-swatch {
  position: absolute;
  inset-inline-start: 0;
  top: calc(0.6875rem - 6px);
  width: 12px;
  height: 12px;
  border-radius: 4px;
  background: var(--swatch);
}
.vessel-label:has(.vessel-jump) .vessel-swatch {
  top: 16px;
}
.vessel-swatch-today {
  top: calc(0.6875rem - 1px);
  height: 0;
  border-top: 3px dashed var(--swatch);
  border-radius: 0;
  background: none;
}
.vessel-amount {
  margin-inline-start: auto;
}
.vessel-jump {
  min-height: 44px;
  text-align: start;
}

/* Seventeen letters across: both the glass and a column of names fit. */
@container (min-width: 17rem) {
  .vessel-figure {
    display: grid;
    grid-template-columns: minmax(0, 54fr) minmax(0, 46fr);
    height: 246px;
    margin-inline: -14px -4px;
    margin-top: var(--labels-over);
  }
  .vessel-glass {
    width: 100%;
  }
  .vessel-leads {
    display: block;
    position: absolute;
    top: 0;
    right: -12px;
    width: 32px;
    height: 246px;
  }
  .vessel-labels {
    display: block;
    min-height: 0;
    position: relative;
    margin: 0 0 0 16px;
  }
  .vessel-label {
    position: absolute;
    inset-inline: 0;
    top: 0;
    display: block;
    min-height: 0;
    padding: 0;
    line-height: 1.25rem;
    white-space: nowrap;
    transform: translateY(var(--label-top));
    transition: transform 520ms cubic-bezier(0.25, 1, 0.5, 1);
  }
  .vessel-label-one {
    display: flex;
    flex-wrap: nowrap;
    gap: 0.375rem;
  }
  .vessel-label-day {
    white-space: normal;
  }
  .vessel-name {
    display: block;
  }
  .vessel-swatch {
    display: none;
  }
  .vessel-amount {
    margin: 0;
    font-size: 1rem;
    line-height: 1.25rem;
  }
  .vessel-label-one .vessel-amount {
    font-size: 0.875rem;
  }
  .vessel-jump {
    position: relative;
    min-height: 0;
  }
  /* The whole of the label for the finger, not its first line. */
  .vessel-jump::before {
    content: '';
    position: absolute;
    inset: -4px -8px calc(-1.25rem - 6px);
  }
}
@media (prefers-reduced-motion: reduce) {
  .vessel-label {
    transition: none;
  }
}
</style>
