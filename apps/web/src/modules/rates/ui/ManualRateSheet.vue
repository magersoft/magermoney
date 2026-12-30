<script setup lang="ts">
/** One override: a currency, a date, its USD price. The dated quote keeps a typo from becoming a rate. */
import { ref, computed, shallowRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  announce,
  InputRow,
  QuickActionSheet,
  amountsHidden,
  useSheetStart,
  useToast,
} from '@magermoney/ui';
import type { RateDto } from '@magermoney/contracts';
import { Decimal } from '@magermoney/domain';
import { AppCurrencySelect } from '@/modules/currencies';
import { ChangedElsewhere, useFormCheck, useWriteHold } from '@/shared/forms';
import { formatRate, type MoneyLocale } from '@/shared/money/format';
import { RecordChangedError } from '@/shared/api/edits';
import { errorKeyFor } from '@/shared/api/error-messages';
import { useOnline } from '@/shared/api/online';
import { formatDay } from '@/shared/dates/format';
import { isStaleRate } from '../domain';
import { useManualRate } from '../application/use-manual-rate';
import { useNewRecordCurrency } from '../application/use-new-record-currency';
import { useRates } from '../application/use-rates';
import { todayIso } from '@/shared/dates/today';

const props = defineProps<{ open: boolean; base?: string }>();
const emit = defineEmits<{ 'update:open': [open: boolean] }>();
const { t, locale } = useI18n();
const { toast } = useToast();
const { set, isPending } = useManualRate();
const hold = useWriteHold('rate', () => props.open);
const busy = computed(() => hold.held.value || isPending.value);
const online = useOnline();
/** Decimal places a rate may be typed with. */
const SCALE = 10;
/* Rates are stored against the dollar, so the dollar cannot be the one being priced. */
const priced = (code: string) => code !== 'USD';
const base = ref(props.base ?? '');
const date = ref(todayIso());
const value = ref('');
const invalid = ref(false);
const dateUnfinished = ref(false);
/** Something of the rate is written: it is the rate of this currency. */
const typed = ref(false);
const picked = ref(false);
/** Nothing is marked before the press, and the press marks everything that is wrong (Q-6). */
const { errors, check, forget } = useFormCheck({
  value: () => {
    if (invalid.value) return t('rates.check', { scale: SCALE });
    return value.value !== '' && new Decimal(value.value).gt(0)
      ? undefined
      : t('rates.valueRequired');
  },
  base: () => (base.value === '' ? t('rates.currencyRequired') : undefined),
  date: () => {
    if (dateUnfinished.value) return t('form.dateUnfinished');
    return date.value === '' ? t('form.dateRequired') : undefined;
  },
});
const { rows, isLoaded } = useRates();
/** The rates as they were when the sheet opened: the list goes on under it. */
const seenRates = shallowRef<RateDto[]>();
/** Changed elsewhere since: `ChangedElsewhere` asks what to do about it. */
const changed = shallowRef<RecordChangedError>();
useSheetStart(
  () => props.open,
  () => {
    base.value = props.base ?? '';
    typed.value = false;
    picked.value = false;
    date.value = todayIso();
    value.value = '';
    changed.value = undefined;
    seenRates.value = isLoaded.value ? rows.value : undefined;
    forget();
  },
);
/** The list may be late: then what came first is what the person has seen. */
watch(rows, (now) => {
  if (props.open && isLoaded.value) seenRates.value ??= now;
});
useNewRecordCurrency({
  taken: () =>
    !props.open || props.base !== undefined || (base.value !== '' && (picked.value || typed.value)),
  put: (code) => (base.value = code),
  among: priced,
});
/**
 * A plain computed rather than an inline `as 'ru' | 'en'` cast in the
 * template: the eslint-plugin-vue template parser misreads the union type's
 * `|` inside a bound attribute as a (deprecated) filter pipe.
 */
const uiLocale = computed(() => locale.value as MoneyLocale);
const quoteHint = computed(() => {
  if (amountsHidden()) return undefined;
  const quote = rows.value.findLast((row) => row.base === base.value);
  if (!quote) return undefined;
  const hint = t('rates.hint', {
    code: quote.base,
    date: formatDay(quote.date, uiLocale.value),
    value: formatRate(new Decimal(quote.value), uiLocale.value),
  });
  return isStaleRate(quote.date) ? `${hint} · ${t('rates.old')}` : hint;
});
function write(next: string) {
  value.value = next;
  typed.value = true;
}
/* What is not a rate yet is typed all the same. */
function judge(now: boolean) {
  invalid.value = now;
  if (now) typed.value = true;
}
/** The person's own rate for that day, as the list had it; one it did not know of is asked about. */
const own = () =>
  seenRates.value?.find(
    (r) => r.source === 'manual' && r.base === base.value && r.date === date.value,
  ) ?? null;
/** The rate as the person has just been shown it, once they write theirs over it. */
let shown: RateDto | null | undefined;
function writeOver({ now }: RecordChangedError) {
  shown = now as RateDto | null;
  void submit();
}
async function submit() {
  const seen = shown === undefined ? own() : shown;
  shown = undefined;
  if (busy.value || !check()) return;
  const letGo = hold.take();
  if (!letGo) return;
  changed.value = undefined;
  try {
    await set({ base: base.value, date: date.value, value: value.value }, seen);
    hold.done();
    announce(t('pending.saved'));
    emit('update:open', false);
  } catch (e) {
    letGo();
    if (hold.leftWith(e)) return;
    if (e instanceof RecordChangedError) changed.value = e;
    else hold.told(toast(() => t(errorKeyFor(e, 'rates.failed'))));
  }
}
</script>

<template>
  <QuickActionSheet
    :open="props.open"
    :title="t('rates.sheetTitle')"
    :amount="value"
    :amount-label="t('rates.value', { code: base })"
    :amount-hint="quoteHint"
    :amount-error="errors.value"
    :amount-invalid-text="t('rates.check', { scale: SCALE })"
    code="USD"
    :scale="SCALE"
    :locale="uiLocale"
    :confirm-label="t('rates.save')"
    :close-label="t('sheet.close')"
    :busy="busy"
    :busy-label="t('pending.recording')"
    :held-by="online ? undefined : t('form.offline')"
    enter-saves
    data-testid="manual-rate-sheet"
    @update:open="emit('update:open', $event)"
    @update:amount="write"
    @amount-invalid-change="judge"
    @confirm="submit"
  >
    <template #fields>
      <AppCurrencySelect
        v-model="base"
        :label="t('rates.currency')"
        :filter="(c) => priced(c.code)"
        :error="errors.base"
        data-testid="manual-base"
        @pick="picked = true"
      />
      <InputRow
        v-model="date"
        :label="t('rates.date')"
        required
        type="date"
        :empty-text="t('form.dateEmpty')"
        :invalid-text="t('form.dateUnfinished')"
        :error="errors.date"
        data-testid="manual-date"
        @invalid-change="dateUnfinished = $event"
      />
    </template>
    <ChangedElsewhere :failure="changed" @mine="writeOver" @theirs="emit('update:open', false)" />
  </QuickActionSheet>
</template>
