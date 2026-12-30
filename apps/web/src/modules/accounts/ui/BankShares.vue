<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ChevronRightIcon } from '@lucide/vue';
import { AmountLockup, cardFillStyle, type AmountLocale, type CardFill } from '@magermoney/ui';
import type { BankShares, Segment, ShareLabel } from '../application/bank-shares';

const { model, banks, label } = defineProps<{
  model: BankShares;
  banks: { name: string; fill: CardFill }[];
  label: (p: ShareLabel) => string;
}>();
const emit = defineEmits<{ jump: [index: number] }>();
const { t, locale } = useI18n();
const bar = useTemplateRef<HTMLElement>('bar');
const selected = ref<number | null>(null);
const open = ref(false);
const index = computed(() => selected.value ?? model.largest);
const current = computed(() => model.segments[index.value]!);
const name = (part: Segment) =>
  part.index < 0 ? t('accounts.shares.others', { n: model.rest.length }) : banks[part.index]!.name;
const style = (part: Segment) =>
  part.index < 0 ? undefined : cardFillStyle(banks[part.index]!.fill);
const hint = computed(() => selected.value === null && !current.value.value);

function select(i: number | null) {
  if (selected.value !== i) open.value = false;
  selected.value = i;
}
watch(
  () => model,
  () => select(null),
  { flush: 'sync' },
);
function keydown(event: KeyboardEvent) {
  const i = index.value;
  const end = model.segments.length - 1;
  const keys: Record<string, number | null> = {
    ArrowLeft: i - 1,
    ArrowDown: i - 1,
    ArrowRight: i + 1,
    ArrowUp: i + 1,
    Home: 0,
    End: end,
    Escape: null,
  };
  const next = keys[event.key];
  if (next === undefined) return;
  event.preventDefault();
  select(next === null ? null : Math.max(0, Math.min(end, next)));
}
function hit(x: number) {
  const children = Array.from(bar.value!.children);
  const i = children.findIndex((child) => x < child.getBoundingClientRect().right + 1);
  select(i === -1 ? children.length - 1 : i);
}
let start: PointerEvent | null = null;
let dragging = false;
function release() {
  start = null;
  dragging = false;
}
function down(e: PointerEvent) {
  if (!e.isPrimary || e.button !== 0) return;
  start = e;
  if (e.pointerType === 'mouse') drag(e);
}
function drag(e: PointerEvent) {
  if (!start || start.pointerId !== e.pointerId) return;
  const dx = Math.abs(e.clientX - start.clientX);
  if (
    !dragging &&
    e.pointerType !== 'mouse' &&
    (dx <= 8 || dx <= Math.abs(e.clientY - start.clientY))
  )
    return;
  if (!dragging) bar.value?.setPointerCapture(e.pointerId);
  dragging = true;
  hit(e.clientX);
}
</script>
<template>
  <div class="mt-3">
    <div
      ref="bar"
      role="slider"
      tabindex="0"
      :aria-label="t('accounts.shares.title')"
      aria-valuemin="1"
      :aria-valuemax="model.segments.length"
      :aria-valuenow="index + 1"
      :aria-valuetext="
        current.percent === null ? name(current) : name(current) + ', ' + label(current.percent)
      "
      class="flex h-[52px] gap-[2px] overflow-hidden rounded-lg outline-offset-[3px] focus-visible:outline-2 focus-visible:outline-ring touch-pan-y select-none cursor-pointer"
      @keydown="keydown"
      @pointerdown="down"
      @pointermove="drag"
      @pointercancel="release"
      @pointerup="release"
      @click="hit($event.clientX)"
    >
      <span
        v-for="(part, i) in model.segments"
        :key="part.index"
        aria-hidden="true"
        class="basis-0 border border-card-edge first:rounded-s-lg last:rounded-e-lg transition-opacity duration-fast motion-reduce:transition-none"
        :class="[
          part.index < 0
            ? 'bg-muted-foreground min-w-[24px]'
            : 'bg-card-fill min-w-[min(8px,var(--room))]',
          selected !== null && selected !== i && 'opacity-30',
        ]"
        :style="{
          ...style(part),
          flexGrow: part.share * 100,
          '--room': 'calc((100% + 2px) / ' + model.segments.length + ' - 2px)',
        }"
      />
    </div>
    <button
      type="button"
      class="flex min-h-[44px] w-full items-center gap-[8px] py-[6px] text-start text-sm [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-ring"
      :aria-expanded="current.index < 0 ? open : undefined"
      :disabled="hint"
      @click="current.index < 0 ? (open = !open) : emit('jump', current.index)"
    >
      <span v-if="hint" class="text-muted-foreground">{{ t('accounts.shares.hidden') }}</span>
      <template v-else>
        <span
          aria-hidden="true"
          class="size-[12px] shrink-0 rounded-[4px] border border-card-edge"
          :class="current.index < 0 ? 'bg-muted-foreground' : 'bg-card-fill'"
          :style="style(current)"
        />
        <span class="min-w-0 flex-1">
          {{
            selected === null
              ? t('accounts.shares.largest', { bank: name(current) })
              : name(current)
          }}
          <span
            v-if="current.value && current.percent !== null"
            class="inline-block max-w-full align-baseline"
          >
            <AmountLockup
              wrap
              :amount="current.value.amount.toFixed(0)"
              :code="current.value.currency.code"
              :scale="0"
              :locale="locale as AmountLocale"
              class="text-start"
            />, {{ label(current.percent) }}
          </span>
        </span>
        <ChevronRightIcon
          aria-hidden="true"
          class="size-[16px] shrink-0 text-muted-foreground"
          :class="current.index < 0 && (open ? '-rotate-90' : 'rotate-90')"
        />
      </template>
    </button>
    <ul v-if="open" class="flex flex-wrap gap-[8px]">
      <li v-for="part in model.rest" :key="part.index" class="max-w-full">
        <button
          type="button"
          class="flex min-h-[44px] items-center gap-[8px] rounded-lg border border-border bg-surface px-[12px] py-[6px] text-sm text-start [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-ring"
          @click="emit('jump', part.index)"
        >
          <span
            class="size-[12px] shrink-0 rounded-[4px] bg-card-fill border border-card-edge"
            :style="style(part)"
          />
          {{ name(part) }}
          <span v-if="part.percent !== null" class="text-muted-foreground">{{
            label(part.percent)
          }}</span>
        </button>
      </li>
    </ul>
    <p v-if="model.debts.length" class="text-sm text-muted-foreground break-words">
      {{ t('accounts.shares.debt', { banks: model.debts.map((i) => banks[i]!.name).join(', ') }) }}
    </p>
  </div>
</template>
