<script setup lang="ts">
/**
 * What the month will leave. We keep no record of what was spent (CONTEXT.md,
 * Spend), so this sets what the month is planned to cost against what it is
 * planned to bring, and leads with the difference.
 *
 * It is a rule and not a ring: the screen has one round body, the capital, and
 * a second one beside it would be read as the same kind of thing.
 *
 * Past the income the rule is full and red, and says so in words as well —
 * colour is never the only carrier.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  AmountLockup,
  ProgressRule,
  formatAmountLockup,
  plainAmount,
  type AmountLocale,
} from '@magermoney/ui';
import type { MonthPlan } from '@magermoney/domain';

const { plan } = defineProps<{ plan: MonthPlan; empty: boolean }>();

const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);

const code = computed(() => plan.remainder.currency.code);
const scale = computed(() => plan.remainder.currency.scale);

/** Drawing only: the rule's fill. Amounts stay decimal everywhere else (ADR 0001). */
const value = computed(() => plan.plannedOutgo.amount.toNumber());
const max = computed(() => plan.netIncome.amount.toNumber());
const over = computed(() => plan.remainder.isNegative());
const noIncome = computed(() => plan.netIncome.isZero());

/* The caption is a sentence, so its amounts are the lockup written out flat. */
const flat = (amount: string) =>
  plainAmount(
    formatAmountLockup(amount, {
      code: code.value,
      locale: amountLocale.value,
      scale: scale.value,
    }),
  );
const caption = computed(() =>
  t('dashboard.budget.caption', {
    outgo: flat(plan.plannedOutgo.round().toString()),
    income: flat(plan.netIncome.round().toString()),
  }),
);
const names = computed(() => plan.unconvertible.map((r) => r.name).join(', '));
</script>

<template>
  <section data-testid="dash-plan" class="flex flex-col gap-3">
    <div
      v-if="empty"
      class="bg-surface shadow-card flex flex-col items-start gap-2 rounded-xl p-4"
      data-testid="dash-plan-empty"
    >
      <h2 class="text-sm text-muted-foreground">
        {{ t('dashboard.plan.title') }}
      </h2>
      <p class="text-sm text-muted-foreground">
        {{ t('dashboard.plan.empty') }}
      </p>
      <RouterLink
        :to="{ name: 'plan', query: { tab: 'income' } }"
        class="inline-flex items-center text-sm text-accent-foreground underline-offset-4 outline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-11"
      >
        {{ t('dashboard.plan.emptyCta') }}
      </RouterLink>
    </div>

    <div v-else class="bg-surface shadow-card flex flex-col gap-2 rounded-xl p-4">
      <h2 class="text-sm text-muted-foreground">
        {{ t('dashboard.plan.title') }}
      </h2>
      <div data-testid="dash-plan-rule" :data-over="over" class="flex flex-col gap-3">
        <p class="flex flex-wrap items-baseline gap-x-2">
          <AmountLockup
            class="text-xl"
            :amount="plan.remainder.toString()"
            :code="code"
            :scale="scale"
            :locale="amountLocale"
          />
          <span class="text-sm text-muted-foreground">
            {{ over ? t('dashboard.budget.over') : t('dashboard.budget.remainder') }}
          </span>
        </p>
        <ProgressRule
          class="h-2.5 bg-surface-sunken"
          :class="over ? '[&>div]:bg-negative' : ''"
          :value="value"
          :max="max"
          :label="t('dashboard.budget.label')"
        />
        <p class="text-sm text-muted-foreground" data-testid="dash-plan-caption">
          {{ noIncome ? t('dashboard.budget.noIncome') : caption }}
        </p>
      </div>
      <p
        v-if="plan.unconvertible.length > 0"
        class="text-xs text-muted-foreground"
        data-testid="dash-plan-unconvertible"
      >
        {{ t('dashboard.unconvertible', { codes: names }) }}
      </p>
    </div>
  </section>
</template>
