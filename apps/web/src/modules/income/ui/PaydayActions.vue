<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { beforeMark, type IncomeSource, type Inflow } from '@magermoney/domain';
import type { IncomeSourceDto } from '@magermoney/contracts';
import { Button, SelectRow, revealFirst } from '@magermoney/ui';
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
type Question = NonNullable<ReturnType<typeof beforeMark>>;
const pending = ref<{ through: string; question: Question; absent: string[] } | null>(null);
const sheet = ref(false);
const short = (day: string) => formatNearDay(day, locale.value as DateLocale);
const guard = doubleTapGuard(() =>
  pending.value ? 'ask:' + pending.value.question.date : options.value[0]?.value,
);
watch([() => props.row.id, () => props.row.version, today], () => {
  pending.value = null;
  sheet.value = false;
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
  const step = pending.value;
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
  const question = check(through, absent, props.inflows);
  pending.value = question ? { through, question, absent } : null;
  if (!question) void mark(props.row, through);
}
function answer() {
  const step = pending.value;
  if (!step || !revealFirst()) return;
  if (step.question.kind === 'missing') {
    request(step.through, [...step.absent, step.question.date]);
  } else {
    pending.value = null;
    void mark(props.row, step.through);
  }
}
async function recorded() {
  const step = pending.value;
  sheet.value = false;
  pending.value = null;
  if (step?.question.kind === 'missing') {
    // Wait for the optimistic receipt (also when parked) to reach the parent.
    await nextTick();
    if (props.source.paidThrough !== step.through) request(step.through, step.absent);
  }
}
</script>

<template>
  <div v-if="options.length" class="text-sm" @click.capture="guard">
    <div v-if="pending" class="space-y-1" role="group" :aria-label="t('income.when')">
      <p class="text-pretty">
        {{
          t(pending.question.kind === 'missing' ? 'income.missingPay' : 'income.confirmPay', {
            dates: short(pending.question.date),
          })
        }}
      </p>
      <Button
        class="h-auto min-h-11 w-full whitespace-normal break-words py-2"
        data-testid="payday-record"
        @click="sheet = true"
      >
        {{ t('inflows.record') }}
      </Button>
      <Button
        class="h-auto min-h-11 w-full whitespace-normal break-words py-2"
        variant="outline"
        :data-testid="pending.question.kind === 'missing' ? 'payday-absent' : 'payday-included'"
        @click="answer"
      >
        {{ t(pending.question.kind === 'missing' ? 'income.absent' : 'income.included') }}
      </Button>
      <Button
        class="h-auto min-h-11 w-full whitespace-normal break-words py-2"
        variant="ghost"
        @click="pending = null"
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
      v-if="sheet && pending"
      :open="true"
      :source-id="row.id"
      :day="pending.question.kind === 'missing' ? pending.question.date : undefined"
      :settling="pending.question.kind === 'missing' ? settles : undefined"
      :mark-through="pending.question.kind === 'confirm' ? pending.through : undefined"
      @update:open="sheet = false"
      @saved="recorded"
    />
  </div>
</template>
