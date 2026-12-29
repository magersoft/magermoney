<script setup lang="ts">
import { computed, ref, watch } from 'vue';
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
const pending = ref<{ through: string; missing: string[] } | null>(null);
const sheet = ref<string>();
const short = (day: string) => formatNearDay(day, locale.value as DateLocale);
const guard = doubleTapGuard(() => (pending.value ? 'question' : options.value[0]?.value));
watch([() => props.row.id, () => props.row.version, today], () => {
  pending.value = null;
});

function request(through: string | undefined) {
  if (!through || !ready.value || !props.inflows || !revealFirst()) return;
  const last = snapshots.snapshots.value.at(-1);
  const check = beforeMark(
    props.source,
    props.inflows,
    today.value,
    last?.kind === 'closed' ? last.takenOn : undefined,
  );
  if (check?.missing) pending.value = { through, missing: check.missing };
  else if (check) sheet.value = through;
  else void mark(props.row, through);
}
function decline() {
  if (!pending.value) return;
  void mark(props.row, pending.value.through);
  pending.value = null;
}
</script>

<template>
  <div v-if="options.length" class="text-sm" @click.capture="guard">
    <div v-if="pending" class="space-y-1" role="group" :aria-label="t('income.when')">
      <p class="text-pretty">
        {{ t('income.missingPay', { dates: pending.missing.map(short).join(', ') }) }}
      </p>
      <Button class="min-h-11 w-full" data-testid="payday-record" @click="sheet = pending.through">
        {{ t('inflows.record') }}
      </Button>
      <Button
        class="min-h-11 w-full"
        variant="outline"
        data-testid="payday-absent"
        @click="decline"
      >
        {{ t(pending.missing.length === 1 ? 'income.absent' : 'income.absentMany') }}
      </Button>
      <Button class="min-h-11 w-full" variant="ghost" @click="pending = null">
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
      :mark-through="sheet"
      @update:open="sheet = undefined"
      @saved="pending = null"
    />
  </div>
</template>
