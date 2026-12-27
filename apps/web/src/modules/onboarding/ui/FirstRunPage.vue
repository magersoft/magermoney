<script setup lang="ts">
/**
 * The first run: one question a screen, how far along it is, and the way out of
 * all of it in the bar. The steps are shown in the order of `STEPS`, and each
 * moves on by itself: this screen only holds what is the same on every one.
 *
 * What is asked and saved belongs to the modules: a step shows what is there
 * already and leads to the module's own form (`FirstRunForm`).
 */
import { computed, type Component } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';
import { Motion } from 'motion-v';
import { ChevronsRightIcon } from '@lucide/vue';
import { fadeUp, useToast } from '@magermoney/ui';
import { usePageAction, usePageTitle } from '@/shared/layout/page-bar';
import { useOnline } from '@/shared/api/online';
import { isStep, type Step } from '../domain/steps';
import { useFirstRun } from '../application/first-run';
import AccountsStep from './AccountsStep.vue';
import BudgetStep from './BudgetStep.vue';
import CurrenciesStep from './CurrenciesStep.vue';
import GoalStep from './GoalStep.vue';
import IncomeStep from './IncomeStep.vue';
import ReadyStep from './ReadyStep.vue';
import StepProgress from './StepProgress.vue';
import UnconfirmedEnd from './UnconfirmedEnd.vue';

const SCREENS: Record<Step, Component> = {
  currencies: CurrenciesStep,
  accounts: AccountsStep,
  income: IncomeStep,
  goal: GoalStep,
  budget: BudgetStep,
  ready: ReadyStep,
};

const { t } = useI18n();
const { toast } = useToast();
const route = useRoute();
const run = useFirstRun();
const online = useOnline();

const step = computed(() =>
  run.running.value && isStep(route.params.step) ? route.params.step : null,
);

usePageTitle(() => (step.value ? t('firstRun.title') : null));
async function skipAll(): Promise<void> {
  if (await run.finish()) toast(() => t('firstRun.again'));
}
/* The last step ends the run with its own button, and there is nothing left to skip. */
usePageAction(() =>
  step.value && step.value !== 'ready'
    ? {
        label: t('firstRun.skipAll'),
        ariaLabel: t('firstRun.skipAllLabel'),
        icon: ChevronsRightIcon,
        pending: run.finishing.value,
        onSelect: () => void skipAll(),
        testid: 'first-run-skip',
      }
    : null,
);
</script>

<template>
  <section v-if="step" class="mx-auto flex max-w-xl flex-col gap-6 pb-8" data-testid="first-run">
    <StepProgress :step="step" />
    <p
      v-if="!online"
      role="status"
      class="rounded-lg bg-surface-sunken px-3 py-2 text-sm"
      data-testid="first-run-offline"
    >
      {{ t('firstRun.offline') }}
    </p>
    <UnconfirmedEnd v-if="run.unconfirmed.value && step !== 'ready'" @retry="skipAll" />
    <Motion :key="step" v-bind="fadeUp">
      <component :is="SCREENS[step]" />
    </Motion>
  </section>
</template>
