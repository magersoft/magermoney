<script setup lang="ts">
/**
 * What the month will leave. We keep no record of what was spent (CONTEXT.md,
 * Spend), so this sets what the month is planned to cost against what it is
 * planned to bring, and leads with the difference.
 *
 * The bar is the number beside it: what is left, as a part of the income. When
 * the plan costs more than the income, it is what is missing, in red, and the
 * words say so too. Without an income there is nothing to be a part of, and no
 * bar.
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

const { plan } = defineProps<{ plan: MonthPlan; empty: boolean }>();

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

const lockup = (m: Money) => ({
  amount: m.round().toString(),
  code: code.value,
  scale: scale.value,
  locale: amountLocale.value,
});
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
      <!-- Too narrow for a long amount and its words on one line, it is two for a short or a hidden one as
           well: what is below does not move with the amounts. -->
      <div data-testid="dash-plan-rule" :data-over="over" class="@container flex flex-col gap-3">
        <p class="flex flex-col gap-x-2 @xs:flex-row @xs:flex-wrap @xs:items-baseline">
          <HeroAmount
            inline
            class="[--hero-size:var(--text-xl)]"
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
          v-if="!noIncome"
          class="h-2.5 bg-surface-sunken"
          :class="over ? '[&>div]:bg-negative' : ''"
          :value="value"
          :max="max"
          :label="over ? t('dashboard.budget.over') : t('dashboard.budget.remainder')"
        />
        <p
          class="min-h-[2lh] text-[min(var(--text-sm),7.5vw)] text-muted-foreground @xs:min-h-0"
          data-testid="dash-plan-caption"
        >
          <template v-if="noIncome">
            {{ t('dashboard.budget.noIncome') }}
          </template>
          <i18n-t v-else keypath="dashboard.budget.caption" scope="global">
            <template #outgo>
              <AmountLockup v-bind="lockup(plan.plannedOutgo)" class="text-ink" />
            </template>
            <template #income>
              <AmountLockup v-bind="lockup(plan.netIncome)" class="text-ink" />
            </template>
          </i18n-t>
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
