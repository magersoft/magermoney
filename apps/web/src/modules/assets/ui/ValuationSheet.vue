<script setup lang="ts">
/**
 * Saying what a thing is worth today — or on some earlier day nobody got round
 * to writing down.
 *
 * One opinion per thing per day: the database says so, and the sheet says the
 * same thing back when the date is already taken, rather than leaving the
 * refusal to look like a failure.
 */
import { computed, ref, shallowRef } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  InputRow,
  QuickActionSheet,
  useSheetStart,
  useToast,
  type AmountLocale,
} from '@magermoney/ui';
import { Decimal } from '@magermoney/domain';
import { errorKeyFor } from '@/shared/api/error-messages';
import { SavedBeforeError } from '@/shared/api/idempotency';
import { isTold } from '@/shared/api/late-answers';
import { useOnline } from '@/shared/api/online';
import { SavedBefore, useFormCheck, useWriteHold } from '@/shared/forms';
import { useAddValuation } from '../application/use-asset-mutations';
import { todayIso } from '@/shared/dates/today';

const props = defineProps<{ open: boolean; assetId: string; currency: string; scale: number }>();
const emit = defineEmits<{ 'update:open': [boolean] }>();

const { t, locale } = useI18n();
const uiLocale = computed(() => locale.value as AmountLocale);
const { toast } = useToast();
const { add, fresh, isPending } = useAddValuation(props.assetId);
const online = useOnline();
/** The first try is saved with other values: `SavedBefore` asks what to do about it. */
const saved = shallowRef<SavedBeforeError>();
const hold = useWriteHold('valuation', () => props.open);
const busy = computed(() => hold.held.value || isPending.value);
/** The days the tries before this one were for: one of them is saved. */
const triedDays = new Set<string>();
/** What another one cannot be: there is one a day. */
const oneADay = ref(false);

const value = ref('');
const valuedOn = ref(todayIso());
const valueInvalid = ref(false);
const dateUnfinished = ref(false);

/** Nothing is marked before the press, and the press marks everything that is wrong (Q-6). */
const { errors, check, forget } = useFormCheck({
  value: () => {
    if (valueInvalid.value) return t('money.checkAmount', { scale: props.scale });
    return value.value !== '' && new Decimal(value.value).gt(0)
      ? undefined
      : t('assets.worthPositive');
  },
  date: () => {
    if (dateUnfinished.value) return t('form.dateUnfinished');
    return valuedOn.value === '' ? t('form.dateRequired') : undefined;
  },
});
useSheetStart(
  () => props.open,
  () => {
    value.value = '';
    valuedOn.value = todayIso();
    triedDays.clear();
    saved.value = undefined;
    hold.opened();
    fresh();
    forget();
  },
);

async function submit() {
  if (busy.value || !check()) return;
  const letGo = hold.take();
  if (!letGo) return;
  const here = hold.here();
  saved.value = undefined;
  const day = valuedOn.value;
  try {
    const made = await add({ value: value.value, valuedOn: day });
    hold.done();
    if (!isTold(made)) toast.success(t('assets.valuationSaved'));
    if (here()) emit('update:open', false);
  } catch (e) {
    letGo();
    if (hold.leftWith(e)) return;
    if (e instanceof SavedBeforeError) {
      oneADay.value = e.same || triedDays.has(day);
      saved.value = e;
      return;
    }
    triedDays.add(day);
    hold.told(toast.error(() => t(errorKeyFor(e, 'assets.valueFailed'))));
  }
}
function openSaved() {
  emit('update:open', false);
}
</script>

<template>
  <QuickActionSheet
    :open="props.open"
    :title="t('assets.revalue')"
    :description="t('assets.revalueHint')"
    :amount="value"
    :amount-label="t('assets.worth')"
    :amount-error="errors.value"
    :amount-invalid-text="t('money.checkAmount', { scale: props.scale })"
    :code="props.currency"
    :scale="props.scale"
    :locale="uiLocale"
    :confirm-label="t('assets.form.save')"
    :close-label="t('sheet.close')"
    :busy="busy"
    :busy-label="t('pending.saving')"
    :held-by="online ? undefined : t('form.offline')"
    enter-saves
    data-testid="valuation-sheet"
    @update:open="emit('update:open', $event)"
    @update:amount="value = $event"
    @amount-invalid-change="valueInvalid = $event"
    @confirm="submit"
  >
    <template #fields>
      <InputRow
        v-model="valuedOn"
        :label="t('assets.valuedOnLabel')"
        required
        type="date"
        :empty-text="t('form.dateEmpty')"
        :invalid-text="t('form.dateUnfinished')"
        :error="errors.date"
        data-testid="valuation-date"
        @invalid-change="dateUnfinished = $event"
      />
    </template>

    <SavedBefore
      :failure="saved"
      :only="oneADay ? t('assets.valuationOneADay') : undefined"
      @open="openSaved"
      @another="submit"
    />
  </QuickActionSheet>
</template>
