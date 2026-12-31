<script setup lang="ts">
/**
 * How much of the month's money has gone by the balances, outside Home: the same
 * number as the vessel's, from the same model, with the day the balances are for.
 * Where nobody knows it there is the reason and the one thing to do about it, in the
 * same words. A month that plans nothing has no such number, and then there is no line.
 */
import { computed, watch } from 'vue';
import { RefreshCwIcon } from '@lucide/vue';
import type { Money } from '@magermoney/domain';
import { SkeletonLine, type AmountLocale } from '@magermoney/ui';
import { OldBalances } from '@/modules/accounts';
import { InflowSheet } from '@/modules/income';
import { formatNearDay, type DateLocale } from '@/shared/dates/format';
import { useToday } from '@/shared/dates/today';
import SumRow from '@/shared/money/SumRow.vue';
import { hasReadProblem } from '@/shared/query/screen-state';
import type { DashboardModel } from '../application/build-dashboard';
import { useDashboard } from '../application/use-dashboard';
import { useNames } from '../application/use-names';
import type { VesselProgress } from '../application/vessel';
import HomeAction from './HomeAction.vue';
import { useNoFact } from './use-no-fact';
import { useVesselWords } from './vessel-words';

const { t, locale } = useVesselWords();
const { model, state, reminder, retry, retrying } = useDashboard();
const today = useToday();
const names = useNames();

type Known = {
  model: DashboardModel;
  progress: Exclude<VesselProgress, { kind: 'no-plan' }>;
};
const known = computed<Known | null>(() => {
  const now = model.value;
  return now && now.progress.kind !== 'no-plan' ? { model: now, progress: now.progress } : null;
});
const reason = useNoFact(
  () =>
    known.value && {
      ...known.value,
      today: today.value,
      reminder: reminder.value,
      names: names.value,
    },
  () => void retry(),
);
const { why, whyText, omitted, opens, toUpdate, month, action, inflowOpen } = reason;

/* A reason that an amount decides is not told while the amounts are hidden, and then any amount is the same mask. */
const fact = computed(() => {
  const now = known.value;
  const asOf = now?.model.asOf;
  if (!now || why.value || !asOf) return null;
  const { progress, model } = now;
  return {
    amount: 'outflows' in progress ? progress.outflows : model.onAccounts,
    asOf,
  };
});
const emit = defineEmits<{ told: [amount: Money | null] }>();
watch(fact, (now) => emit('told', now?.amount ?? null), { immediate: true });
/** The source is known when it is its pay day that has passed. */
const inflowSource = computed(() =>
  why.value?.code === 'missing-inflow' ? why.value.sources[0] : undefined,
);
</script>

<template>
  <div
    v-if="state === 'loading'"
    aria-hidden="true"
    class="flex min-h-14 flex-col justify-center px-2 py-2"
    data-testid="gone-loading"
  >
    <SkeletonLine class="w-40" />
    <SkeletonLine size="xs" class="w-20" />
  </div>
  <SumRow
    v-else-if="fact"
    :label="t('dashboard.goneFromAccounts.title')"
    :note="
      t('dashboard.goneFromAccounts.asOf', { date: formatNearDay(fact.asOf, locale as DateLocale) })
    "
    :amount="fact.amount"
    variant="out"
    :locale="locale as AmountLocale"
    data-testid="gone-from-accounts"
  />
  <div
    v-else-if="known || hasReadProblem(state)"
    class="flex flex-col gap-1 px-2 py-3"
    data-testid="gone-unknown"
    :data-reason="why?.code"
  >
    <p class="text-sm font-medium">
      {{ t('dashboard.goneFromAccounts.title') }}
    </p>
    <template v-if="known">
      <p class="text-sm">
        {{ whyText }}
      </p>
      <p v-if="omitted" class="text-sm text-muted-foreground wrap-anywhere">
        {{ t('dashboard.unconvertible', { codes: omitted }) }}
      </p>
      <p v-if="opens" class="text-sm text-muted-foreground">
        {{ opens }}
      </p>
      <!-- Always mounted, as on Home: the first balance of a round may settle the reason. -->
      <OldBalances :ids="toUpdate">
        <template #default="{ open }">
          <HomeAction
            v-if="why"
            class="mt-2"
            data-testid="gone-action"
            :icon="RefreshCwIcon"
            :label="t('dashboard.vessel.do.balances')"
            :sub="
              why.code === 'old-balances' && known.progress.closable
                ? t('dashboard.vessel.do.thenClose', { month })
                : undefined
            "
            @click="open"
          />
        </template>
      </OldBalances>
      <HomeAction
        v-if="action"
        class="mt-2"
        data-testid="gone-action"
        :icon="action.icon"
        :label="action.label"
        :sub="action.sub"
        :to="action.to"
        :pending="!!why?.code.endsWith('not-loaded') && retrying"
        :pending-label="t('readState.retrying')"
        @click="action.press?.()"
      />
    </template>
    <template v-else>
      <p class="text-sm">
        {{ t('dashboard.vessel.why.notLoaded') }}
      </p>
      <HomeAction
        class="mt-2"
        data-testid="gone-action"
        :icon="RefreshCwIcon"
        :label="t('dashboard.error.retry')"
        :pending="retrying"
        :pending-label="t('readState.retrying')"
        @click="retry"
      />
    </template>
  </div>
  <!-- A receipt can explain the rise before its write has finished. -->
  <InflowSheet
    v-if="why?.code === 'missing-inflow' || why?.code === 'more-money' || inflowOpen"
    v-model:open="inflowOpen"
    :held="t('dashboard.vessel.held.any')"
    v-bind="inflowSource ? { sourceId: inflowSource } : {}"
  />
</template>
