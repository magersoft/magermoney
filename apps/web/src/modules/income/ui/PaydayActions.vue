<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { beforeMark, type IncomeSource, type Inflow } from '@magermoney/domain';
import type { IncomeSourceDto } from '@magermoney/contracts';
import { Button, SelectRow, amountsHidden, revealFirst } from '@magermoney/ui';
import { useSnapshots } from '@/modules/snapshots';
import { useToday } from '@/shared/dates/today';
import { formatNearDay, type DateLocale } from '@/shared/dates/format';
import { doubleTapGuard } from '@/shared/layout/double-tap';
import { paydayOptions, usePaydayMark } from '../application/payday';
import InflowSheet from './InflowSheet.vue';

const props = defineProps<{
  source: IncomeSource;
  row: IncomeSourceDto;
  inflows: Inflow[] | undefined;
}>();
const { t, locale } = useI18n();
const today = useToday();
const snapshots = useSnapshots();
const { mark, marking } = usePaydayMark();
const options = computed(() =>
  paydayOptions(props.source, today.value, locale.value as DateLocale),
);
const ready = computed(
  () => props.inflows !== undefined && snapshots.isLoaded.value && !marking.value,
);
// Keep the choice, not the answer. A parked receipt can reach the list
// after the sheet has closed, and the next question must follow it.
const choice = ref<{ through: string; absent: string[] } | null>(null);
const pending = computed(() => {
  const step = choice.value;
  if (!step || !props.inflows || amountsHidden()) return null;
  const question = check(step.through, step.absent, props.inflows);
  return question ? { ...step, question } : null;
});
// An open sheet still belongs to the date the person tapped.
const sheet = ref<typeof pending.value>(null);
const short = (day: string) => formatNearDay(day, locale.value as DateLocale);
const dates = computed(() => {
  const step = pending.value;
  if (!step) return [];
  if (step.question.kind === 'missing') return [short(step.question.date)];
  return options.value.filter((o) => o.value <= step.through).map((o) => short(o.value));
});
const dateList = computed(() => new Intl.ListFormat(locale.value).format(dates.value));
const guard = doubleTapGuard(() =>
  pending.value ? 'ask:' + pending.value.question.date : options.value[0]?.value,
);
watch([() => props.row.id, () => props.row.version, today], () => {
  choice.value = null;
  sheet.value = null;
});

function check(through: string, absent: string[], inflows: Inflow[]) {
  const last = snapshots.snapshots.value.at(-1);
  return beforeMark({
    source: props.source,
    inflows,
    today: today.value,
    closedOn: last?.kind === 'closed' ? last.takenOn : undefined,
    through,
    absent,
  });
}
// When the missing receipt also covers the advance, the same write must
// carry its cutoff, so Undo takes both back together.
function settles(receipt: Inflow) {
  const step = sheet.value;
  if (
    !step ||
    !props.inflows ||
    receipt.incomeSourceId !== props.source.id ||
    receipt.receivedOn >= step.through ||
    check(step.through, step.absent, [...props.inflows, receipt])
  )
    return;
  return { date: step.through, next: options.value.find((o) => o.through === step.through)?.value };
}
function request(through: string | undefined, absent: string[] = []) {
  if (!through || !ready.value || !props.inflows || !revealFirst()) return;
  choice.value = { through, absent };
  if (!pending.value) {
    choice.value = null;
    void mark(props.row, through);
  }
}
function answer() {
  const step = pending.value;
  if (!step || !revealFirst()) return;
  if (step.question.kind === 'missing') {
    request(step.through, [...step.absent, step.question.date]);
  } else {
    choice.value = null;
    void mark(props.row, step.through);
  }
}
function recorded() {
  if (sheet.value?.question.kind === 'confirm') choice.value = null;
  sheet.value = null;
}
watch(pending, (step) => {
  if (!step) choice.value = null;
});
</script>

<template>
  <div v-if="options.length" class="text-sm" @click.capture="guard">
    <div v-if="pending" class="space-y-1" role="group" :aria-label="t('income.when')">
      <p class="text-pretty">
        {{
          t(
            pending.question.kind === 'missing'
              ? 'income.missingPay'
              : dates.length > 1
                ? 'income.confirmMany'
                : 'income.confirmPay',
            {
              dates: dateList,
            },
          )
        }}
      </p>
      <Button
        class="h-auto min-h-11 w-full whitespace-normal break-words py-2"
        data-testid="payday-record"
        @click="sheet = pending"
      >
        {{ t('inflows.record') }}
      </Button>
      <Button
        class="h-auto min-h-11 w-full whitespace-normal break-words py-2"
        variant="outline"
        :data-testid="pending.question.kind === 'missing' ? 'payday-absent' : 'payday-included'"
        @click="answer"
      >
        {{
          t(
            pending.question.kind === 'missing'
              ? 'income.absent'
              : dates.length > 1
                ? 'income.includedMany'
                : 'income.included',
          )
        }}
      </Button>
      <Button
        class="h-auto min-h-11 w-full whitespace-normal break-words py-2"
        variant="ghost"
        @click="choice = null"
      >
        {{ t('income.source.cancel') }}
      </Button>
    </div>
    <template v-else>
      <SelectRow
        v-if="options.length > 1"
        :model-value="options[0]!.value"
        :options="options"
        :label="t('income.when')"
        :disabled="!ready"
        data-testid="next-payday"
        @update:model-value="(date) => request(options.find((o) => o.value === date)?.through)"
      />
      <Button
        variant="ghost"
        class="h-auto min-h-11 max-w-full whitespace-normal text-accent-foreground"
        :disabled="!ready"
        data-testid="payday-mark"
        @click="request(options[0]!.value)"
      >
        {{ t('income.receivedOn', { date: short(options[0]!.value) }) }}
      </Button>
    </template>
    <InflowSheet
      v-if="sheet"
      :open="true"
      :source-id="row.id"
      :day="sheet.question.kind === 'missing' ? sheet.question.date : undefined"
      :settling="sheet.question.kind === 'missing' ? settles : undefined"
      :mark-through="sheet.question.kind === 'confirm' ? sheet.through : undefined"
      @update:open="sheet = null"
      @saved="recorded"
    />
  </div>
</template>
