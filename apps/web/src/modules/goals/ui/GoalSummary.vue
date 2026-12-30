<script setup lang="ts">
/**
 * The head of a goal's own screen, in the order it is asked about: is it on
 * time and what does it take, how much is there, how did it grow. The forecast
 * says what it was measured by, so nobody takes it for a promise.
 */
import { computed, toRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';
import type { AccountDto } from '@magermoney/contracts';
import { compareMonths, firstDayOf, type GoalProgress } from '@magermoney/domain';
import {
  type AmountLocale,
  HeroAmount,
  Skeleton,
  SkeletonLine,
  amountsHidden,
} from '@magermoney/ui';
import { DisplayEquivalent, RateNote, oldestRate, useRates } from '@/modules/rates';
import { formatMonthName, formatMonthOf, type DateLocale } from '@/shared/dates/format';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import AmountText from '@/shared/money/AmountText.vue';
import { formatOwnMoney } from '@/shared/money/format';
import type { FundingGoal } from '../application/funding';
import GoalRelief from './GoalRelief.vue';
import GoalVerdict from './GoalVerdict.vue';
import { useGoalStory } from './use-goal-story';

const props = defineProps<{
  goal: FundingGoal;
  progress: GoalProgress | undefined;
  progressUnavailable?: boolean;
  linked: AccountDto[];
}>();

const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);
const dateLocale = computed(() => locale.value as DateLocale);
const rates = useRates();
const {
  counted,
  outlook,
  pace,
  measured,
  months,
  retry,
  words,
  deadline,
  left,
  uncounted,
  leftOut,
} = useGoalStory(toRef(props, 'goal'), toRef(props, 'progress'), toRef(props, 'linked'));

const underway = computed(() =>
  !amountsHidden() && outlook.value?.kind === 'underway' ? outlook.value : null,
);
/** Which months the pace is the average of, and that it holds only while they repeat. */
const basis = computed(() => {
  if (!measured.value || underway.value?.forecast.kind !== 'date') return null;
  const { from, to } = measured.value;
  const month = formatMonthName(firstDayOf(to), dateLocale.value);
  return compareMonths(from, to) === 0
    ? t('goals.outlook.basisOne', { month })
    : t('goals.outlook.basis', {
        from: formatMonthOf(firstDayOf(from), dateLocale.value),
        to: month,
      });
});
/** Whether any of the money had to be converted, and by rates of which day. */
const ratesOf = computed(() => {
  const codes = counted.value.map((a) => a.currency);
  return codes.some((code) => code !== props.goal.target.currency.code)
    ? oldestRate(rates.rows.value, [...codes, props.goal.target.currency.code])
    : null;
});
const drawn = computed(
  () => months.value.length > 0 && (amountsHidden() || months.value.some((m) => m.total)),
);
</script>

<template>
  <div class="flex flex-col gap-5" data-testid="goal-summary">
    <GoalVerdict v-if="words" :words="words" size="lg" />
    <p v-else-if="!progress && !progressUnavailable" class="text-muted-foreground text-sm">
      {{ t('goals.progressPending') }}
    </p>

    <div class="flex flex-col gap-1">
      <template v-if="progress && !uncounted">
        <p class="text-muted-foreground text-sm">
          {{ t('goals.reachedLabel') }}
        </p>
        <HeroAmount
          class="[--hero-size:2.75rem] lg:[--hero-size:4rem]"
          data-testid="goal-funded"
          :amount="progress.funded.toString()"
          :code="goal.target.currency.code"
          :scale="goal.target.currency.scale"
          :locale="amountLocale"
        />
        <i18n-t
          :keypath="left ? 'goals.relief.ofLeft' : 'goals.relief.of'"
          tag="p"
          scope="global"
          class="text-base text-pretty tabular-nums"
          data-testid="goal-of"
        >
          <template #target>
            <AmountText
              :text="formatOwnMoney(goal.target, amountLocale)"
              :code="goal.target.currency.code"
            />
          </template>
          <template #left>
            <AmountText :text="left ?? ''" :code="goal.target.currency.code" />
          </template>
        </i18n-t>
        <DisplayEquivalent
          class="text-muted-foreground"
          data-testid="goal-equivalent"
          :amount="progress.funded.toString()"
          :target="goal.target.toString()"
          :currency="goal.target.currency.code"
        />
      </template>
      <p
        v-if="goal.basis"
        class="text-muted-foreground text-sm wrap-anywhere"
        data-testid="goal-basis-rule"
      >
        {{ goal.basis }}
      </p>
      <p v-if="deadline" class="text-muted-foreground text-sm" data-testid="goal-deadline">
        {{ deadline.whole }}
        <SkeletonLine v-if="words?.pending" class="w-40" aria-hidden="true" />
      </p>
      <RouterLink
        v-else-if="underway"
        :to="{ name: 'goal-edit', params: { id: goal.id } }"
        class="text-accent-foreground -mx-1 inline-flex min-h-11 items-center self-start rounded-lg px-1 text-sm underline-offset-4 outline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
        data-testid="goal-set-date"
      >
        {{ t('goals.outlook.setDate') }}
      </RouterLink>
      <p
        v-for="note in leftOut"
        :key="note.id"
        class="text-sm"
        :data-testid="`goal-left-out-${note.id}`"
      >
        {{ note.text }}
        <RouterLink
          v-if="note.id === 'noRate'"
          to="/settings/rates"
          class="text-accent-foreground inline-flex min-h-11 items-center underline underline-offset-4 outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
        >
          {{ t('goals.outlook.openRates') }}
        </RouterLink>
      </p>
    </div>

    <ReadProblem
      v-if="pace === 'failed'"
      state="failed"
      :title="t('goals.outlook.journalFailed')"
      :pending="false"
      @retry="retry"
    />
    <Skeleton v-else-if="pace === 'loading'" class="h-[256px] w-full rounded-xl md:h-[316px]" />
    <GoalRelief v-else-if="drawn" :goal="goal" :months="months" />

    <div v-if="basis || ratesOf || words?.pending" class="flex flex-col gap-1">
      <template v-if="words?.pending">
        <SkeletonLine class="w-72" aria-hidden="true" />
        <SkeletonLine class="w-40" aria-hidden="true" />
      </template>
      <p v-if="basis" class="text-muted-foreground text-sm text-pretty" data-testid="goal-basis">
        {{ basis }}
      </p>
      <RateNote v-if="ratesOf" :date="ratesOf" />
    </div>
  </div>
</template>
