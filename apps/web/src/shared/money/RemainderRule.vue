<script setup lang="ts">
/**
 * What the month will leave. We keep no record of what was spent (CONTEXT.md,
 * Spend), so this sets what the month is planned to cost against what it is
 * planned to bring, and leads with the difference. Home and the Plan show the
 * one figure, so they show it with the one component.
 *
 * The bar is the number beside it: what is left, as a part of the income. When
 * the plan costs more than the income, it is what is missing, in red, and the
 * words say so too. Without an income there is nothing to be left of: no figure, no
 * bar, only what to do about it, or the day it starts when there is one waiting.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  AmountLockup,
  HeroAmount,
  ProgressRule,
  amountsHidden,
  type AmountLocale,
} from '@magermoney/ui';
import type { Money, MonthPlan } from '@magermoney/domain';
import { formatDay, type DateLocale } from '../dates/format';

const { plan, testPrefix, outgoShown } = defineProps<{
  plan: MonthPlan;
  testPrefix: string;
  outgoShown?: boolean;
}>();

const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);

const code = computed(() => plan.remainder.currency.code);
const scale = computed(() => plan.remainder.currency.scale);

/** Drawing only: the bar's fill. Amounts stay decimal everywhere else (ADR 0001). */
const value = computed(() => Math.abs(plan.remainder.amount.toNumber()));
const max = computed(() => plan.netIncome.amount.toNumber());
const over = computed(() => !amountsHidden() && plan.remainder.isNegative());
/* Hidden, an income of nothing is an amount like any other. */
const noIncome = computed(() => !amountsHidden() && plan.netIncome.isZero());
/** Why there is none. «Add one» is said only to whoever has not. */
const why = computed(() => {
  if (plan.unconvertible.some((r) => r.kind === 'source')) return t('plan.remainder.noRate');
  return plan.incomeFrom
    ? t('plan.remainder.incomeFrom', {
        date: formatDay(plan.incomeFrom, locale.value as DateLocale),
      })
    : t('plan.remainder.noIncome');
});
const says = computed(() => t(over.value ? 'plan.remainder.over' : 'plan.remainder.left'));

const lockup = (m: Money) => ({
  amount: m.round().toString(),
  code: code.value,
  scale: scale.value,
  locale: amountLocale.value,
});
</script>

<template>
  <!-- Too narrow for a long amount and its words on one line, it is two for a short or a hidden one as
       well: what is below does not move with the amounts. -->
  <div :data-testid="`${testPrefix}-rule`" :data-over="over" class="@container flex flex-col gap-3">
    <p v-if="!noIncome" class="flex flex-col gap-x-2 @xs:flex-row @xs:flex-wrap @xs:items-baseline">
      <HeroAmount
        inline
        class="[--hero-size:var(--text-xl)]"
        :amount="plan.remainder.toString()"
        :code="code"
        :scale="scale"
        :locale="amountLocale"
      />
      <span class="text-sm text-muted-foreground">{{ says }}</span>
    </p>
    <ProgressRule
      v-if="!noIncome"
      class="h-2.5 bg-surface-sunken"
      :class="over ? '[&>div]:bg-negative' : ''"
      :value="value"
      :max="max"
      :label="says"
    />
    <p
      class="min-h-[2lh] text-[min(var(--text-sm),7.5vw)] text-muted-foreground @sm:min-h-0"
      :class="outgoShown && !noIncome ? 'sr-only' : ''"
      :data-testid="`${testPrefix}-caption`"
    >
      <template v-if="noIncome">
        {{ why }}
      </template>
      <i18n-t v-else keypath="plan.remainder.caption" scope="global">
        <template #outgo>
          <AmountLockup v-bind="lockup(plan.plannedOutgo)" variant="out" />
        </template>
        <template #income>
          <AmountLockup v-bind="lockup(plan.netIncome)" variant="in" />
        </template>
      </i18n-t>
    </p>
  </div>
</template>
