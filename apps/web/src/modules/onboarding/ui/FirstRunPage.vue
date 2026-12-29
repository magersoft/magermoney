<script setup lang="ts">
/**
 * The first run: one question a screen, how far along it is, and the way out of
 * all of it in the bar. The steps are shown in the order of `STEPS`, and each
 * moves on by itself: this screen only holds what is the same on every one.
 *
 * What is asked and saved belongs to the modules: a step shows what is there
 * already and leads to the module's own form. The form stands here in the place
 * of the question, under the same progress, and once it is saved the person is
 * back at the question. The way out of all of it is not beside a form: a form's
 * own is Back, which asks about what is typed.
 */
import { computed, type Component } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import { Motion } from 'motion-v';
import { XIcon } from '@lucide/vue';
import { fadeUp, useToast } from '@magermoney/ui';
import { AccountFormPage } from '@/modules/accounts';
import { BudgetFormPage } from '@/modules/budgets';
import { GoalFormPage } from '@/modules/goals';
import { IncomeSourceFormPage } from '@/modules/income';
import { provideAfterSave } from '@/shared/forms';
import { doubleTapGuard } from '@/shared/layout/double-tap';
import { usePageAction, usePageTitle } from '@/shared/layout/page-bar';
import { useOnline } from '@/shared/api/online';
import { isStep, pathOf, type Step } from '../domain/steps';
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
const FORMS: Partial<Record<Step, Component>> = {
  accounts: AccountFormPage,
  income: IncomeSourceFormPage,
  goal: GoalFormPage,
  budget: BudgetFormPage,
};

const { t } = useI18n();
const { toast } = useToast();
const route = useRoute();
const router = useRouter();
const run = useFirstRun();
const online = useOnline();

const step = computed(() =>
  run.running.value && isStep(route.params.step) ? route.params.step : null,
);

const form = computed(() =>
  step.value && route.name !== 'first-run' ? FORMS[step.value] : undefined,
);

/* Back rather than on: the question is the entry before the form, and stepping back leaves one of it. */
provideAfterSave(async () => {
  const question = pathOf(step.value!);
  if (router.options.history.state.back === question) router.back();
  else await router.replace(question);
});

/* A form says its own name. */
usePageTitle(() => (step.value && !form.value ? t('firstRun.title') : null));
async function endAll(): Promise<void> {
  if (await run.finish()) toast(() => t('firstRun.again'));
}
/* The last step ends the run with its own button. */
usePageAction(() =>
  step.value && step.value !== 'ready' && !form.value
    ? {
        label: t('firstRun.end'),
        ariaLabel: t('firstRun.endLabel'),
        icon: XIcon,
        pending: run.finishing.value,
        pendingLabel: t('pending.finishing'),
        onSelect: () => void endAll(),
        testid: 'first-run-skip',
      }
    : null,
);

/* The next question has its buttons where this one had them, and a saved form gives way to its list. */
const guardTap = doubleTapGuard(() => route.path);
</script>

<template>
  <section
    v-if="step"
    class="mx-auto flex max-w-xl flex-col gap-6 pb-8"
    data-testid="first-run"
    @click.capture="guardTap"
  >
    <StepProgress :step="step" />
    <p
      v-if="!online"
      role="status"
      class="rounded-lg bg-surface-sunken px-3 py-2 text-sm"
      data-testid="first-run-offline"
    >
      {{ t('firstRun.offline') }}
    </p>
    <UnconfirmedEnd v-if="run.unconfirmed.value && step !== 'ready'" @retry="endAll" />
    <Motion :key="route.path" v-bind="fadeUp">
      <component :is="form ?? SCREENS[step]" />
    </Motion>
  </section>
</template>
