<script setup lang="ts">
/**
 * The Goals segment: what the money is still on its way to.
 *
 * Archived goals are served with the rest and filtered out here — the API has
 * no opinion about what a screen shows, and the same list feeds the picker on
 * an account's screen.
 *
 * A failed request answers with no rows exactly as an empty account does, so
 * the error state comes first: "no goals yet" would be a lie about the plan
 * rather than about the request.
 *
 * The nearest deadline stands first, goals without one last, and under them
 * all the ones that are reached: nothing is left to do about those. That they
 * are is told by amounts, so while they are hidden the dates alone decide.
 */
import { computed, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';
import { RouterLink } from 'vue-router';
import { Motion } from 'motion-v';
import { Button, Skeleton, amountsHidden, listStagger } from '@magermoney/ui';
import { goalReached, type GoalProgress } from '@magermoney/domain';
import { ACCOUNTS_KEY, useAccounts } from '@/modules/accounts';
import { CURRENCIES_KEY, useCurrencyRegistry } from '@/modules/currencies';
import { ratesKey, useRates } from '@/modules/rates';
import { links, splitOf } from '../application/funding';
import { progressOf } from '../application/use-goal-progress';
import { GOALS_KEY, useGoals } from '../application/use-goals';
import GoalCard from './GoalCard.vue';

/** Nothing here yet: the way to add stands in the middle, and the bar's own has to go (P-5). */
const emit = defineEmits<{ empty: [empty: boolean] }>();

const { t } = useI18n();
const { goals } = useGoals();
const { state, retry, retrying } = useReadRegion({ keys: () => [GOALS_KEY] });
const accounts = useAccounts();
const rates = useRates();
const registry = useCurrencyRegistry();
const {
  state: progressState,
  retry: retryProgress,
  retrying: progressRetrying,
} = useReadRegion({ keys: () => [ACCOUNTS_KEY, ratesKey(), CURRENCIES_KEY] });

const active = computed(() =>
  goals.value
    .filter((g) => g.archivedAt === null)
    .sort(
      (a, b) =>
        (a.targetDate ?? '9999').localeCompare(b.targetDate ?? '9999') || a.sortOrder - b.sortOrder,
    ),
);
const isEmpty = computed(() => state.value === 'ready' && active.value.length === 0);
watch(isEmpty, (empty) => emit('empty', empty), { immediate: true });

/**
 * Progress for every goal at once, from one accounts query — a per-card query
 * would be one request per goal for the same list.
 */
const progressById = computed(() => {
  if (!accounts.isLoaded.value) return new Map<string, GoalProgress | undefined>();
  const table = rates.table.value;
  const split = table
    ? splitOf(active.value, accounts.accounts.value, table, registry.value)
    : undefined;
  return new Map(
    active.value.map((g) => [
      g.id,
      progressOf(g, accounts.accounts.value, table, registry.value, split),
    ]),
  );
});
const listed = computed(() => {
  if (amountsHidden()) return active.value;
  const done = (id: string) => {
    const progress = progressById.value.get(id);
    return Number(progress !== undefined && goalReached(progress));
  };
  return [...active.value].sort((a, b) => done(a.id) - done(b.id));
});
const linkedOf = (goalId: string) =>
  accounts.accounts.value.filter((a) => links(a).includes(goalId));
</script>

<template>
  <section class="flex flex-col gap-4" data-testid="goals-segment">
    <h2 class="sr-only">
      {{ t('goals.title') }}
    </h2>

    <div v-if="hasReadProblem(state)" data-testid="goals-error">
      <ReadProblem
        :state="state"
        :title="t('goals.error.title')"
        :pending="retrying"
        @retry="retry"
      />
    </div>

    <div v-else-if="state === 'loading'" class="flex flex-col gap-3">
      <Skeleton class="h-40 w-full rounded-xl" />
      <Skeleton class="h-40 w-full rounded-xl" />
    </div>

    <div
      v-else-if="isEmpty"
      class="bg-surface shadow-card mt-4 flex flex-col items-start gap-2 rounded-xl p-5"
      data-testid="goals-empty"
    >
      <p class="text-base font-semibold">
        {{ t('goals.empty.title') }}
      </p>
      <p class="text-muted-foreground max-w-prose text-sm">
        {{ t('goals.empty.body') }}
      </p>
      <Button as-child class="mt-2 min-h-11 rounded-xl px-4">
        <RouterLink :to="{ name: 'goal-new' }" data-testid="goals-add">
          {{ t('goals.add') }}
        </RouterLink>
      </Button>
    </div>

    <template v-else>
      <ReadProblem
        v-if="hasReadProblem(progressState)"
        :state="progressState"
        :title="t('goals.progressFailed')"
        :pending="progressRetrying"
        @retry="retryProgress"
      />
      <ul class="flex list-none flex-col gap-3 p-0">
        <Motion v-for="(g, i) in listed" :key="g.id" as="li" v-bind="listStagger(i)">
          <RouterLink
            :to="{ name: 'goal', params: { id: g.id } }"
            class="block rounded-xl outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <GoalCard
              :goal="g"
              :progress="progressById.get(g.id)"
              :progress-unavailable="hasReadProblem(progressState)"
              :linked="linkedOf(g.id)"
            />
          </RouterLink>
        </Motion>
      </ul>
    </template>
  </section>
</template>
