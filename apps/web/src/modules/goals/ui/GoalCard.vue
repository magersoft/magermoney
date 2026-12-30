<script setup lang="ts">
/**
 * One goal in the list. A person opens the list to learn one thing, whether
 * they are on time, so that stands first and in words, with what it takes
 * under it. Then how much there is of how much, with the bar of that very
 * amount, and the date its owner set. A goal that is reached asks for nothing,
 * so it says only that.
 */
import { DisplayEquivalent } from '@/modules/rates';
import { computed, toRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { MarkDisc, ProgressRule, type AmountLocale } from '@magermoney/ui';
import type { AccountDto } from '@magermoney/contracts';
import { links } from '../application/funding';
import type { FundingGoal } from '../application/funding';
import type { GoalProgress } from '@magermoney/domain';
import AmountText from '@/shared/money/AmountText.vue';
import { formatOwnMoney } from '@/shared/money/format';
import GoalVerdict from './GoalVerdict.vue';
import { useGoalStory } from './use-goal-story';

const props = defineProps<{
  goal: FundingGoal;
  rank: number;
  progress: GoalProgress | undefined;
  progressUnavailable?: boolean;
  /** The accounts funding this goal: the card measures its own pace by their journals. */
  linked: AccountDto[];
}>();

const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);
const { counted, words, reached, deadline, uncounted, leftOut } = useGoalStory(
  toRef(props, 'goal'),
  toRef(props, 'progress'),
  toRef(props, 'linked'),
);
const percent = computed(() =>
  props.progress && counted.value.length > 0 && !uncounted.value
    ? Math.round(props.progress.ratio * 100)
    : null,
);
</script>

<template>
  <article
    class="bg-surface shadow-card flex flex-col gap-3 rounded-xl p-4"
    :data-testid="`goal-card-${goal.id}`"
  >
    <header class="flex min-w-0 flex-wrap items-center gap-3">
      <MarkDisc :emoji="goal.icon" :color="goal.color" :name="goal.name" class="size-9" />
      <!-- With large text the words go under the disc: beside it there is no room for one. -->
      <div class="flex min-w-0 flex-[1_1_7rem] flex-col gap-0.5">
        <h3 class="text-base font-medium wrap-break-word">
          {{ goal.name }}
        </h3>
        <span
          v-if="linked.some((a) => !a.archivedAt && links(a).length > 1)"
          class="text-muted-foreground text-sm"
          >{{ t('goals.rank', { n: rank }) }}</span
        >
        <GoalVerdict v-if="words && reached" :words="words" size="sm" />
      </div>
    </header>

    <p v-if="goal.basis" class="text-muted-foreground text-sm wrap-anywhere">
      {{ goal.basis }}
    </p>
    <p v-if="goal.issue && goal.issue !== 'hidden'" class="text-sm">
      <template v-if="goal.issue === 'split'">
        {{ t('goals.knownTarget', { amount: formatOwnMoney(goal.target, amountLocale) }) }}
      </template>
      {{ t('goals.issue.' + goal.issue) }}
    </p>
    <GoalVerdict v-else-if="words && !reached" :words="words" />
    <p
      v-else-if="!goal.issue && !words && !progress && !progressUnavailable"
      class="text-muted-foreground text-sm"
    >
      {{ t('goals.progressPending') }}
    </p>

    <div v-if="progress && !uncounted" class="flex flex-col gap-2">
      <i18n-t
        v-if="!reached"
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
      <DisplayEquivalent
        class="text-muted-foreground"
        data-testid="goal-equivalent"
        :amount="progress.funded.toString()"
        :target="goal.target.toString()"
        :currency="goal.target.currency.code"
      />
      <ProgressRule
        v-if="!reached && percent !== null"
        :value="percent"
        :max="100"
        :label="t('goals.progressLabel', { name: goal.name, percent })"
      />
    </div>

    <!-- Said to be late, it has said when: the month would be the same thing again. -->
    <p
      v-if="deadline && !reached"
      class="text-muted-foreground text-sm"
      :data-testid="`goal-deadline-${goal.id}`"
    >
      {{ words?.tone === 'bad' ? deadline.day : deadline.whole }}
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
