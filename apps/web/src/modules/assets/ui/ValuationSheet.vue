<script setup lang="ts">
/**
 * Saying what a thing is worth today — or on some earlier day nobody got round
 * to writing down.
 *
 * One opinion per thing per day: the database says so, and the sheet says the
 * same thing back when the date is already taken, rather than leaving the
 * refusal to look like a failure.
 */
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  InputRow,
  QuickActionSheet,
  useSheetStart,
  useToast,
  type AmountLocale,
} from '@magermoney/ui';
import { Decimal } from '@magermoney/domain';
import { todayIso } from '@/modules/rates';
import { errorKeyFor } from '@/shared/api/error-messages';
import { useOnline } from '@/shared/api/online';
import { useFormCheck } from '@/shared/forms';
import { useAddValuation } from '../application/use-asset-mutations';

const props = defineProps<{ open: boolean; assetId: string; currency: string; scale: number }>();
const emit = defineEmits<{ 'update:open': [boolean] }>();

const { t, locale } = useI18n();
const uiLocale = computed(() => locale.value as AmountLocale);
const { toast } = useToast();
const { add, isPending } = useAddValuation(props.assetId);
const online = useOnline();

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
    forget();
  },
);

async function submit() {
  if (!check() || isPending.value) return;
  try {
    await add({ value: value.value, valuedOn: valuedOn.value });
    toast.success(t('assets.valuationSaved'));
    emit('update:open', false);
  } catch (e) {
    toast.error(() => t(errorKeyFor(e, 'assets.valueFailed')));
  }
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
    :busy="isPending"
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
  </QuickActionSheet>
</template>
