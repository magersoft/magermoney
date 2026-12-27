<script setup lang="ts">
/**
 * A year of a goal's accounts, and the goal as a line over them
 * (docs/design/direction.md, «Рельеф цели»). The layers are currencies, as on
 * Home, and every month stands at today's rates in the goal's own currency: a
 * month is higher than the last only for money put in.
 */
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { firstDayOf, type FundedMonth, type Goal, type Money } from '@magermoney/domain';
import { AmountLockup, amountsHidden, hiddenAmountLabel, type AmountLocale } from '@magermoney/ui';
import { capitalTint } from '@/modules/snapshots';
import { formatMonth, formatMonthShort, type DateLocale } from '@/shared/dates/format';
import AmountText from '@/shared/money/AmountText.vue';
import { formatMoney, formatOwnMoney } from '@/shared/money/format';
import { MonthSteps, ReliefStage, reliefScale, scaleLabel, type ReliefBody } from '@/shared/relief';

const { goal, months } = defineProps<{
  goal: Goal;
  /** Oldest first. The first one is not drawn: it is what the second grew from. */
  months: readonly FundedMonth[];
}>();

const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);
const dateLocale = computed(() => locale.value as DateLocale);

const shown = computed(() => months.slice(1));
const at = ref(shown.value.length - 1);
watch(
  () => shown.value.length,
  (length) => (at.value = length - 1),
);
const isNow = computed(() => at.value === shown.value.length - 1);

/* The largest over the year stands on the ground, so no layer changes places on the way. */
const order = computed(() => {
  const sums = new Map<string, number>();
  for (const m of shown.value)
    for (const h of m.held)
      sums.set(h.code, (sums.get(h.code) ?? 0) + Math.abs(h.value.amount.toNumber()));
  return [...sums].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([code]) => code);
});
/* Floats from here on, for drawing only (ADR 0001). */
const target = computed(() => goal.target.amount.toNumber());
const body = computed<ReliefBody>(() => {
  const drawn = shown.value.map((m, i) => ({
    id: firstDayOf(m.month),
    january: m.month.month === 1,
    state:
      m.total === null
        ? ('gap' as const)
        : i === shown.value.length - 1
          ? ('open' as const)
          : ('closed' as const),
    layers: order.value.flatMap((code) => {
      const held = m.held.find((h) => h.code === code);
      return held ? [{ code, value: held.value.amount.toNumber() }] : [];
    }),
  }));
  return { months: drawn, ...reliefScale(drawn, target.value) };
});

const end = (value: number) => scaleLabel(value, goal.target.currency, amountLocale.value);
const ends = computed(() => ({ top: end(body.value.limit), bottom: end(-body.value.depth) }));
const level = computed(() => ({
  value: target.value,
  label: t('goals.relief.line', {
    amount: formatMoney(goal.target.toString(), goal.target.currency.code, amountLocale.value, {
      kind: goal.target.currency.kind,
      scale: Math.min(goal.target.amount.decimalPlaces(), goal.target.currency.scale),
    }),
  }),
}));
const ticks = computed(() =>
  shown.value.map((m, i) => ({
    month: i,
    label: formatMonthShort(firstDayOf(m.month), dateLocale.value),
  })),
);

const picked = computed(() => shown.value[at.value]);
/** What the month did to the money. Between two months that know the same accounts, or it is not a change. */
const change = computed(() => {
  if (amountsHidden()) return '0';
  const before = months[at.value];
  const now = picked.value;
  if (!before?.complete || !now?.complete || !before.total || !now.total) return null;
  const moved = now.total.subtract(before.total);
  return moved.isOk() ? moved.value.toString() : null;
});
/*
 * What is there now and what is left stand above the picture already, so this
 * month says what it began with, as the account's does.
 */
const reading = (spoken: boolean): { key: string; amounts: Record<string, string> } => {
  const month = picked.value;
  const own = (m: Money) => formatOwnMoney(m, amountLocale.value, { spoken });
  const before = months[at.value]?.total ?? goal.target;
  if (isNow.value && change.value !== null)
    return { key: 'goals.relief.began', amounts: { from: own(before) } };
  if (amountsHidden())
    return { key: 'goals.relief.held', amounts: { held: own(before), left: own(before) } };
  if (!month?.total)
    return { key: `goals.relief.${month?.unpriced ? 'unpriced' : 'blank'}`, amounts: {} };
  /* A debt with no rate: neither what is left nor that it is all there can be said. */
  if (month.owing) return { key: 'goals.relief.only', amounts: { held: own(month.total) } };
  const left = goal.target.subtract(month.total);
  const short = left.isOk() && left.value.round().amount.gt(0) ? left.value : null;
  return short
    ? { key: 'goals.relief.held', amounts: { held: own(month.total), left: own(short) } }
    : { key: 'goals.relief.done', amounts: { held: own(month.total) } };
};
const what = computed(() => reading(false));
/** Why the amount is not all of it: an account with no rate, or one with no balance yet by then. */
const part = computed(() => {
  const month = picked.value;
  if (amountsHidden() || !month?.total || month.complete) return null;
  return t(month.unpriced ? 'goals.relief.partRate' : 'goals.relief.part');
});
const name = computed(() =>
  picked.value ? formatMonth(firstDayOf(picked.value.month), dateLocale.value) : '',
);
const says = computed(() => {
  const { key, amounts } = reading(true);
  return t('goals.relief.says', {
    month: name.value,
    what: amountsHidden()
      ? hiddenAmountLabel()
      : `${t(key, amounts)}${part.value ? `. ${part.value}` : ''}`,
  });
});
</script>

<template>
  <section
    class="flex min-w-0 flex-col gap-2"
    data-testid="goal-relief"
    :aria-label="t('goals.relief.title')"
  >
    <div class="flex items-center gap-x-2" data-testid="goal-relief-reading">
      <div class="min-w-0 flex-1">
        <p
          class="flex min-h-6 flex-wrap items-baseline justify-between gap-x-3 text-base font-medium"
        >
          <span>{{ name }}</span>
          <AmountLockup
            v-if="change !== null"
            :amount="change"
            :code="goal.target.currency.code"
            :scale="goal.target.currency.scale"
            :locale="amountLocale"
            variant="change"
            data-testid="goal-relief-change"
          />
        </p>
        <p class="min-h-10 text-sm text-muted-foreground tabular-nums sm:min-h-5">
          <i18n-t :keypath="what.key" tag="span" scope="global">
            <template v-for="(text, amount) in what.amounts" :key="amount" #[amount]>
              <AmountText :text="text" :code="goal.target.currency.code" />
            </template>
          </i18n-t>
          <span v-if="part">. {{ part }}</span>
        </p>
      </div>
      <MonthSteps class="-me-3" :at="at" :count="shown.length" :says="says" @read="at = $event" />
    </div>
    <ReliefStage
      class="-mx-4 h-[200px] md:h-[260px] lg:h-[340px]"
      :body="body"
      :tint="capitalTint"
      :reading="isNow ? null : at"
      :level="level"
      :ends="ends"
      :ticks="ticks"
      :label="t('goals.relief.label')"
      :says="says"
      @read="at = $event"
    />
  </section>
</template>
