<script setup lang="ts">
/** The block headings below are the keyboard controls and the legend. */
import { computed, onScopeDispose, shallowRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useMediaQuery } from '@vueuse/core';
import type { Money } from '@magermoney/domain';
import { AmountLockup, type AmountLocale } from '@magermoney/ui';
import type { Share } from './shares';

const props = defineProps<{ groups: Share[]; whole: Money; picked: string | null }>();
const emit = defineEmits<{ pick: [id: string] }>();
const { t, locale } = useI18n();
const active = computed(() => props.groups.find((g) => g.id === props.picked && g.priced));
const motion = useMediaQuery('(prefers-reduced-motion: no-preference)');
const target = computed(() => {
  const slices = props.groups.filter((g) => g.share > 0);
  // Reserve a short tick even when rounding would hide a tiny subscription.
  const lengths = slices.map((g) => Math.max(0.004, g.share));
  const sum = lengths.reduce((a, b) => a + b, 0);
  let start = 0;
  return slices.map((group, i) => {
    const length = (lengths[i]! / sum) * 100;
    const arc = { group, start, length };
    start += length;
    return arc;
  });
});
const arcs = shallowRef(target.value);
const counted = shallowRef(props.whole.amount);
let frame = 0;
watch(
  [target, motion],
  ([next, animate], old) => {
    cancelAnimationFrame(frame);
    const before = arcs.value,
      initial = !old?.length;
    const from = initial ? props.whole.amount.mul(0) : props.whole.amount;
    const end = props.whole.amount;
    const finish = () => {
      arcs.value = next;
      counted.value = end;
    };
    if (!animate || !next.length) {
      finish();
      return;
    }
    const start = performance.now();
    function step(now: number) {
      const elapsed = Math.max(0, now - start) / (initial ? 400 : 240);
      if (elapsed >= 1) {
        finish();
        return;
      }
      const progress = initial ? 1 - (1 - elapsed) ** 2 : 1 - (1 - elapsed) ** 4;
      counted.value = from.plus(end.minus(from).mul(String(progress)));
      arcs.value = next.map(({ group, length, start }) => {
        const prior = before.find((a) => a.group.id === group.id);
        if (initial)
          return { group, start, length: Math.min(length, Math.max(0, 100 * progress - start)) };
        return {
          group,
          start: start + ((prior?.start ?? start) - start) * (1 - progress),
          length: length + ((prior?.length ?? 0) - length) * (1 - progress),
        };
      });
      frame = requestAnimationFrame(step);
    }
    step(start);
  },
  { immediate: true },
);
onScopeDispose(() => cancelAnimationFrame(frame));
const counting = computed(() => !active.value && !counted.value.eq(props.whole.amount));
</script>
<template>
  <div
    data-testid="expenses-ring"
    class="relative mx-auto aspect-square w-full max-w-[15rem] @container"
  >
    <svg aria-hidden="true" viewBox="0 0 100 100" class="size-full -rotate-90">
      <circle cx="50" cy="50" r="42" stroke-width="13" fill="none" class="stroke-surface-sunken" />
      <circle
        v-for="{ group, length, start } in arcs"
        :key="group.id"
        cx="50"
        cy="50"
        r="42"
        pathLength="100"
        fill="none"
        :data-segment-id="group.id"
        :data-active="picked === group.id"
        :stroke-width="picked === group.id ? 15 : 13"
        :stroke-dasharray="
          Math.max(0, length - (arcs.length > 1 ? Math.min(0.55, length * 0.3) : 0)) + ' 101'
        "
        :stroke-dashoffset="-start"
        :style="group.tint"
        class="cursor-pointer stroke-segment transition-opacity duration-fast motion-reduce:transition-none"
        :class="active && picked !== group.id && 'opacity-30'"
        @click="emit('pick', group.id)"
      />
    </svg>
    <div
      data-testid="expenses-centre"
      class="pointer-events-none absolute inset-[20%] flex flex-col items-center justify-center gap-1 text-center"
    >
      <span class="max-w-full truncate text-[min(var(--text-sm),7cqw)] text-muted-foreground">{{
        active?.name ?? t('expenses.whole')
      }}</span>
      <!-- The accessible answer never steps through the intermediate frames. -->
      <AmountLockup
        v-if="counting"
        aria-hidden="true"
        wrap
        class="text-[min(var(--text-2xl),10cqw)] text-center"
        variant="out"
        :amount="counted.toString()"
        :code="whole.currency.code"
        :scale="whole.currency.scale"
        :locale="locale as AmountLocale"
      />
      <AmountLockup
        :class="counting && 'sr-only'"
        :data-testid="active ? undefined : 'expenses-planned'"
        wrap
        class="text-[min(var(--text-2xl),10cqw)] text-center"
        :variant="active?.limits.length ? 'balance' : 'out'"
        :amount="(active?.shown ?? whole).toString()"
        :code="whole.currency.code"
        :scale="whole.currency.scale"
        :locale="locale as AmountLocale"
      />
    </div>
  </div>
</template>
