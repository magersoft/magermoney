<script setup lang="ts">
/**
 * One goal in the list. A person opens the list to learn one thing, whether
 * they are on time, so that stands first and in words, with what it takes
 * under it. Then how much there is of how much, with the bar of that very
 * amount, and the date its owner set.
 */
import { computed, toRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { MarkDisc, ProgressRule, type AmountLocale } from '@magermoney/ui';
import type { AccountDto } from '@magermoney/contracts';
import type { Goal, GoalProgress } from '@magermoney/domain';
import AmountText from '@/shared/money/AmountText.vue';
import { formatOwnMoney } from '@/shared/money/format';
import GoalVerdict from './GoalVerdict.vue';
import { useGoalStory } from './use-goal-story';

const props = defineProps<{
  goal: Goal;
  progress: GoalProgress | undefined;
  progressUnavailable?: boolean;
  /** The accounts funding this goal: the card measures its own pace by their journals. */
  linked: AccountDto[];
}>();

const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);
const { words, deadline, left, uncounted, leftOut } = useGoalStory(
  toRef(props, 'goal'),
  toRef(props, 'progress'),
  toRef(props, 'linked'),
);
const percent = computed(() =>
  props.progress && props.linked.length > 0 && !uncounted.value
    ? Math.round(props.progress.ratio * 100)
    : null,
);
</script>

<template>
  <article
    class="bg-surface shadow-card flex flex-col gap-3 rounded-xl p-4"
    :data-testid="`goal-card-${goal.id}`"
  >
    <header class="flex min-w-0 items-center gap-3">
      <MarkDisc :emoji="goal.icon" :color="goal.color" :name="goal.name" class="size-9" />
      <h3 class="min-w-0 text-base font-medium break-words">
        {{ goal.name }}
      </h3>
    </header>

    <GoalVerdict v-if="words" :words="words" />
    <p v-else-if="!progress && !progressUnavailable" class="text-muted-foreground text-sm">
      {{ t('goals.progressPending') }}
    </p>

    <div v-if="progress && !uncounted" class="flex flex-col gap-2">
      <i18n-t
        keypath="goals.fundedOf"
        tag="p"
        scope="global"
        class="text-base tabular-nums"
        :data-testid="`goal-of-${goal.id}`"
      >
        <template #funded>
          <AmountText
            :text="formatOwnMoney(progress.funded, amountLocale)"
            :code="goal.target.currency.code"
          />
        </template>
        <template #target>
          <AmountText
            :text="formatOwnMoney(goal.target, amountLocale)"
            :code="goal.target.currency.code"
          />
        </template>
      </i18n-t>
      <ProgressRule
        v-if="percent !== null"
        :value="percent"
        :max="100"
        :label="t('goals.progressLabel', { name: goal.name, percent })"
      />
      <p v-if="left" class="text-sm tabular-nums" :data-testid="`goal-left-${goal.id}`">
        {{ t('goals.outlook.left', { left }) }}
      </p>
    </div>

    <p
      v-if="deadline"
      class="text-muted-foreground text-sm"
      :data-testid="`goal-deadline-${goal.id}`"
    >
      {{ deadline }}
    </p>
    <p
      v-for="note in leftOut"
      :key="note.id"
      class="text-muted-foreground text-sm"
      :data-testid="`goal-left-out-${note.id}`"
    >
      {{ note.text }}
    </p>
  </article>
</template>
