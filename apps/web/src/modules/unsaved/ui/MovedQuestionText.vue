<script setup lang="ts">
/**
 * The question of a write that came late over a balance, without its buttons
 * (ADR 0008): what the person wrote and when, what has come to the account since, one
 * operation a line, and what they are asked. Told by what they know the operations by,
 * so nobody has to close the card and look for them. Never mounted while amounts are
 * hidden: how many lines there are says something of the money too.
 */
import { computed } from 'vue';
import { useUnsavedWords } from './unsaved-words';
import { formatDay, formatTime, type DateLocale } from '@/shared/dates/format';
import { localDay, todayIso } from '@/shared/dates/today';
import AmountText from '@/shared/money/AmountText.vue';
import type { MovedOperation, MovedQuestion } from '../application/describe-unsaved';

const { question, madeAt, money } = defineProps<{
  question: MovedQuestion;
  /** When the write in question was made. */
  madeAt: string;
  money: (
    amount: { value: string; currency: string },
    look?: { flow?: 'in'; signed?: boolean },
  ) => string;
}>();
const { t, locale } = useUnsavedWords();
const uiLocale = computed(() => locale.value as DateLocale);

const sentenceTime = (iso: string) => {
  const time = formatTime(iso, uiLocale.value);
  return localDay(iso) === todayIso()
    ? t('unsaved.moved.today', { time })
    : t('unsaved.moved.onDay', { day: formatDay(localDay(iso), uiLocale.value), time });
};
const lead = computed(() =>
  t(question.lead, {
    when: sentenceTime(madeAt),
    amount: question.typed ? money(question.typed) : '',
  }),
);
/** The time alone for what came on the day the write was made, which the sentence above has said. */
const cameAt = ({ cameAt: at, day }: MovedOperation) => {
  if (at === null) return undefined;
  const time = formatTime(at, uiLocale.value);
  const when =
    localDay(at) === localDay(madeAt)
      ? time
      : `${formatDay(localDay(at), uiLocale.value)}, ${time}`;
  return day === null
    ? when
    : t('unsaved.moved.dated', { when, day: formatDay(day, uiLocale.value) });
};
const LOOKS = {
  inflow: { flow: 'in' },
  transfer: { signed: true },
  balance: {},
} as const;
</script>

<template>
  <div class="mt-3 text-sm">
    <p class="break-words">
      {{ lead }}
    </p>
    <ul v-if="question.operations.length" class="mt-2 flex list-none flex-col gap-2 p-0">
      <li
        v-for="(operation, i) in question.operations"
        :key="i"
        data-testid="moved-operation"
        class="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3"
      >
        <span class="font-medium break-words">{{
          t(operation.key, { name: operation.name ?? '' })
        }}</span>
        <AmountText
          class="tabular text-right"
          :flow="operation.of === 'inflow' ? 'in' : undefined"
          :text="money(operation.amount, LOOKS[operation.of])"
          :code="operation.amount.currency"
        />
        <time
          v-if="operation.cameAt"
          :datetime="operation.cameAt"
          class="text-muted-foreground col-span-2 text-xs"
          >{{ cameAt(operation) }}</time
        >
        <template v-if="operation.with">
          <span class="text-muted-foreground">{{ t(question.withKey) }}</span>
          <AmountText
            class="tabular text-right"
            :text="money(operation.with)"
            :code="operation.with.currency"
          />
        </template>
      </li>
      <li v-if="question.more" class="text-muted-foreground">
        {{ t('unsaved.moved.more', { n: question.more }) }}
      </li>
    </ul>
    <p v-if="question.now" class="mt-3 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3">
      <span class="text-muted-foreground">{{ t('unsaved.moved.now') }}</span>
      <AmountText
        class="tabular text-right"
        :text="money(question.now)"
        :code="question.now.currency"
      />
    </p>
    <p v-if="question.other" class="mt-3 break-words">
      {{ t('unsaved.moved.other', { account: question.other }) }}
    </p>
    <p class="mt-3 font-medium">
      {{ t(question.ask, question.operations.length + question.more) }}
    </p>
  </div>
</template>
