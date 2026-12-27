<script setup lang="ts">
/**
 * The end: what is there now, and the button that writes the end down and opens
 * Home. A PIN is offered above the button and does not hold it up.
 */
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { Button } from '@magermoney/ui';
import { useAccounts } from '@/modules/accounts';
import { useBudgets } from '@/modules/budgets';
import { useCurrencyList } from '@/modules/currencies';
import { useGoals } from '@/modules/goals';
import { useIncomeSources } from '@/modules/income';
import { useFirstRun } from '../application/first-run';
import FirstColumn from './FirstColumn.vue';
import PinOffer from './PinOffer.vue';
import StepQuestion from './StepQuestion.vue';
import UnconfirmedEnd from './UnconfirmedEnd.vue';

const { t } = useI18n();
const run = useFirstRun();
const { currencies } = useCurrencyList();
const { accounts } = useAccounts();
const { sources } = useIncomeSources();
const { goals } = useGoals();
const { budgets } = useBudgets();

const names = (list: readonly { name: string }[]) => list.map((entry) => entry.name).join(', ');
const saved = computed(() =>
  [
    { key: 'accounts', names: names(accounts.value.filter((a) => a.archivedAt === null)) },
    { key: 'income', names: names(sources.value) },
    { key: 'goal', names: names(goals.value.filter((g) => g.archivedAt === null)) },
    { key: 'budget', names: names(budgets.value) },
  ].filter((line) => line.names !== ''),
);
const lines = computed(() => [
  { key: 'currencies', names: currencies.value.map((c) => c.code).join(', ') },
  ...saved.value,
]);
const some = computed(() => saved.value.length > 0);
const settingPin = ref(false);
</script>

<template>
  <StepQuestion
    :title="t(some ? 'firstRun.ready.title' : 'firstRun.ready.titleEmpty')"
    :hint="t(some ? 'firstRun.ready.hint' : 'firstRun.ready.hintEmpty')"
  >
    <FirstColumn />
    <dl
      class="flex flex-col gap-3 rounded-xl bg-surface p-4 shadow-card"
      :aria-label="t('firstRun.ready.list')"
      data-testid="first-run-summary"
    >
      <div v-for="line in lines" :key="line.key" class="flex flex-wrap gap-x-4">
        <dt class="w-24 shrink-0 text-sm leading-6 text-muted-foreground">
          {{ t(`firstRun.ready.${line.key}`) }}
        </dt>
        <dd class="min-w-0 flex-[1_1_10rem] text-base leading-6 wrap-anywhere">
          {{ line.names }}
        </dd>
      </div>
    </dl>
    <PinOffer v-model:open="settingPin" />
    <template #foot>
      <UnconfirmedEnd v-if="run.unconfirmed.value" @retry="run.finish" />
      <Button
        v-else
        type="button"
        :variant="settingPin ? 'outline' : 'default'"
        class="h-auto min-h-12 w-full py-2 text-base whitespace-normal"
        :aria-disabled="run.finishing.value || undefined"
        :aria-busy="run.finishing.value || undefined"
        data-testid="first-run-finish"
        @click="run.finish"
      >
        {{ t('firstRun.ready.finish') }}
      </Button>
    </template>
  </StepQuestion>
</template>
