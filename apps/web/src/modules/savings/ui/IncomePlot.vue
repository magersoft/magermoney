<script setup lang="ts">
import { computed, ref } from 'vue';
import type { IncomeYear } from '@magermoney/domain';
import { ChevronDownIcon } from '@lucide/vue';
import { formatOwnMoney, type MoneyLocale } from '@/shared/money/format';
import { niceLimit, scaleLabel } from '@/shared/relief';
import { HATCH, INK_KEPT } from './lockup';
import { useHistoryWords } from './history-words';

const { years, at, caption, ongoing, code } = defineProps<{
  years: IncomeYear[];
  at: number;
  caption: string;
  ongoing: string;
  code: string;
}>();
const emit = defineEmits<{ select: [index: number] }>();
const { t, locale } = useHistoryWords();
const zoom = ref(false);
const groups = computed(() =>
  Array.from({ length: Math.ceil(years.length / 4) }, (_, i) => {
    const start = i * 4;
    const first = years[start]!.year;
    const last = years[Math.min(start + 3, years.length - 1)]!.year;
    return { start, label: first === last ? String(first) : first + '–' + last };
  }),
);
const start = computed(() => (zoom.value ? Math.floor(at / 4) * 4 : 0));
const shown = computed(() => (zoom.value ? years.slice(start.value, start.value + 4) : years));
function range(event: Event) {
  const value = (event.target as HTMLSelectElement).value;
  zoom.value = value !== 'all';
  const first = Number(value);
  if (zoom.value && !(at >= first && at < first + 4))
    emit('select', Math.min(first + 3, years.length - 1));
}
// Only the drawing uses floats (ADR 0001).
const limit = computed(() =>
  niceLimit(Math.max(...shown.value.map((y) => y.total?.amount.toNumber() ?? 0)) * 1.08),
);
const scale = computed(() => {
  const unit = shown.value.find((y) => y.total)?.total?.currency;
  return unit && limit.value
    ? t('annual.scale', { end: scaleLabel(limit.value, unit, locale.value as MoneyLocale) })
    : '';
});
const reading = computed(() => {
  const row = years[at]!;
  const money = row.total
    ? formatOwnMoney(row.total, locale.value as MoneyLocale, { spoken: true, flow: 'in' })
    : row.sheet && !row.imported
      ? t('annual.limited')
      : t('results.income.missing');
  return [row.year, money, caption].join(', ');
});
const last = computed(() => start.value + shown.value.length - 1);
function key(event: KeyboardEvent) {
  const keys: Record<string, number> = {
    ArrowLeft: at - 1,
    ArrowDown: at - 1,
    ArrowRight: at + 1,
    ArrowUp: at + 1,
    Home: start.value,
    End: last.value,
    Escape: last.value,
  };
  const index = keys[event.key];
  if (index === undefined) return;
  event.preventDefault();
  emit('select', Math.max(start.value, Math.min(last.value, index)));
}
let drag: { id: number; x: number; y: number; initial: number; axis?: 'x' | 'y' } | null = null;
function begin(e: PointerEvent) {
  if (!e.isPrimary || e.button !== 0) return;
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, initial: at };
}
function move(e: PointerEvent) {
  if (!drag || drag.id !== e.pointerId) return;
  const dx = Math.abs(e.clientX - drag.x),
    dy = Math.abs(e.clientY - drag.y);
  if (!drag.axis && Math.max(dx, dy) > 8) drag.axis = dx > dy ? 'x' : 'y';
  if (drag.axis === 'x' || (e.type === 'pointerup' && !drag.axis)) {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const i = Math.floor(((e.clientX - rect.left) * shown.value.length) / rect.width);
    emit('select', Math.min(last.value, start.value + Math.max(0, i)));
  }
  if (e.type === 'pointerup') drag = null;
}
function cancel(e: PointerEvent) {
  if (drag?.id !== e.pointerId) return;
  emit('select', drag.initial);
  drag = null;
}
</script>

<template>
  <div>
    <div class="mb-2 flex flex-wrap items-center justify-between gap-x-3">
      <label
        class="relative flex min-h-11 items-center gap-1 text-sm font-medium text-accent-foreground has-focus-visible:outline-2"
      >
        {{ zoom ? groups[start / 4]?.label : t('annual.all') }}
        <ChevronDownIcon class="size-4" aria-hidden="true" />
        <select
          :aria-label="t('annual.range')"
          class="absolute inset-0 w-full cursor-pointer text-base opacity-0"
          :value="zoom ? start : 'all'"
          @change="range"
        >
          <option value="all">{{ t('annual.all') }}</option>
          <option v-for="group in groups" :key="group.start" :value="group.start">
            {{ group.label }}
          </option>
        </select>
      </label>
      <span class="text-xs text-muted-foreground tabular-nums">{{ scale }}</span>
    </div>
    <div
      role="slider"
      tabindex="0"
      :aria-label="t('results.income.title')"
      :aria-valuemin="shown[0]!.year"
      :aria-valuemax="shown.at(-1)!.year"
      :aria-valuenow="years[at]!.year"
      :aria-valuetext="reading"
      class="flex cursor-crosshair touch-pan-y border-t border-line outline-offset-4 select-none focus-visible:outline-2 focus-visible:outline-ring"
      @keydown="key"
      @pointerdown="begin"
      @pointermove="move"
      @pointerup="move"
      @pointercancel="cancel"
    >
      <div
        v-for="(row, i) in shown"
        :key="row.year"
        aria-hidden="true"
        class="min-w-0 flex-1 rounded-lg"
        :class="i + start === at && 'bg-accent'"
      >
        <div
          class="flex h-[140px] items-end justify-center border-b border-muted-foreground lg:h-60"
        >
          <span
            v-if="row.total"
            class="w-[68%] max-w-12 rounded-t-sm text-inflow"
            :class="[INK_KEPT, row.complete ? 'bg-current' : HATCH]"
            :style="{ height: (limit ? (row.total.amount.toNumber() / limit) * 100 : 0) + '%' }"
          />
          <span v-else>–</span>
        </div>
        <div
          class="mx-auto flex h-8 w-4/5 items-center justify-center border-b-[3px] text-[12px] tabular-nums"
          :class="
            i + start === at
              ? 'border-accent-foreground font-semibold'
              : 'border-transparent text-muted-foreground'
          "
        >
          {{ shown.length > 5 ? String(row.year).slice(-2) : row.year }}
        </div>
      </div>
    </div>
    <div class="mt-2 text-center text-xs text-muted-foreground">
      <p v-if="shown.some((y) => !y.complete)">
        <span
          class="me-2 inline-block size-3 align-middle text-inflow"
          :class="HATCH"
          aria-hidden="true"
        />{{
          shown.some((y) => y.current) && !shown.some((y) => !y.complete && !y.current)
            ? ongoing
            : t('annual.incomplete')
        }}
      </p>
      <p v-if="shown.some((y) => !y.total)">
        {{ t('annual.noPrice', { code }) }}
      </p>
    </div>
  </div>
</template>
