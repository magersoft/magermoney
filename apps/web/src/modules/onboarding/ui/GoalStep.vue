<script setup lang="ts">
/**
 * What is being saved for. A goal is counted by the accounts linked to it, one
 * goal an account, so the step says which are free, and leads back to add one
 * when there are none.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';
import { useAccounts } from '@/modules/accounts';
import { GOALS_KEY, useGoals } from '@/modules/goals';
import { pathOf } from '../domain/steps';
import EntriesStep, { type Entry } from './EntriesStep.vue';

const { t } = useI18n();
const { goals } = useGoals();
const { accounts, isLoaded } = useAccounts();
const entries = computed<Entry[]>(() =>
  goals.value
    .filter((g) => g.archivedAt === null)
    .map((g) => ({ id: g.id, name: g.name, ...(g.issue ? {} : { amount: g.target }) })),
);
const held = computed(() => accounts.value.filter((a) => a.archivedAt === null));
const free = computed(() =>
  held.value.filter((a) => !(a.goalIds?.length ?? a.goalId)).map((a) => a.name),
);
</script>

<template>
  <EntriesStep step="goal" :entries="entries" :query-key="GOALS_KEY">
    <p v-if="isLoaded && held.length === 0" class="text-sm" data-testid="goal-no-accounts">
      {{ t('firstRun.goal.noAccounts') }}
      <RouterLink
        :to="pathOf('accounts')"
        class="-my-3 inline-block py-3 font-medium text-accent-foreground underline-offset-4 outline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
      >
        {{ t('firstRun.goal.addAccount') }}
      </RouterLink>
    </p>
    <p v-else-if="free.length > 0" class="text-sm wrap-anywhere" data-testid="goal-funding">
      {{ t('firstRun.goal.funding', { names: free.join(', ') }) }}
    </p>
  </EntriesStep>
</template>
