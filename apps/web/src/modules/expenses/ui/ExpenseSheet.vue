<script setup lang="ts">
/**
 * A new regular expense, written in passing from the «+»: the amount first and
 * largest, the kind of operation as a segment under it, and everything else as
 * rows. The same expense as an entity of the plan, new or being changed, is a
 * screen — `ExpenseFormPage` — and both write it through `useExpenseForm`.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  DayOfMonthPicker,
  InputRow,
  QuickActionSheet,
  useToast,
  type SegmentedOption,
} from '@magermoney/ui';
import { AppCurrencySelect } from '@/modules/currencies';
import { useOnline } from '@/shared/api/online';
import { errorKeyFor } from '@/shared/api/error-messages';
import { useWriteHold } from '@/shared/forms';
import ExpenseFields from './ExpenseFields.vue';
import { useExpenseForm } from './use-expense-form';

const props = withDefaults(
  defineProps<{
    open: boolean;
    /** The operation segment, when the sheet is one of several. */
    types?: readonly SegmentedOption[];
    type?: string;
  }>(),
  { types: () => [], type: '' },
);
const emit = defineEmits<{
  'update:open': [open: boolean];
  'update:type': [type: string];
  /** Saved: the screen decides where that leaves the person. */
  done: [];
}>();

const { t } = useI18n();
const { toast } = useToast();
const online = useOnline();
const expense = useExpenseForm();
const { form, errors, scale, amountLocale } = expense;
const hold = useWriteHold(() => props.open);
const busy = computed(() => hold.held.value || expense.busy.value);

async function submit() {
  if (busy.value || !expense.check()) return;
  const letGo = hold.take();
  if (!letGo) return;
  try {
    await expense.save();
    emit('done');
  } catch (e) {
    letGo();
    /* The sheet stays open: a failed save must leave what was typed where it is. */
    toast(() => t(errorKeyFor(e, 'expenses.form.saveFailed')));
  }
}
</script>

<template>
  <QuickActionSheet
    :open="props.open"
    :title="t('expenses.form.createTitle')"
    :amount="form.amount"
    :amount-label="t('expenses.form.amount')"
    :amount-error="errors.amount ?? errors.currency"
    :code="form.currency"
    :scale="scale"
    :locale="amountLocale"
    :types="props.types"
    :type="props.type"
    :type-label="t('quick.type')"
    :confirm-label="t('expenses.form.create')"
    :close-label="t('expenses.form.cancel')"
    :confirm-disabled="busy"
    :held-by="online ? undefined : t('form.offline')"
    data-testid="expense-form"
    @update:open="emit('update:open', $event)"
    @update:amount="form.amount = $event"
    @update:type="emit('update:type', $event)"
    @confirm="submit"
  >
    <template #currency>
      <AppCurrencySelect
        variant="compact"
        :model-value="form.currency"
        :label="t('expenses.form.currency')"
        :error="errors.currency"
        data-testid="expense-currency"
        @pick="form.currency = $event"
      />
    </template>

    <template #fields>
      <InputRow
        v-model="form.name"
        :label="t('expenses.form.name')"
        required
        :error="errors.name"
        maxlength="80"
        data-testid="expense-name"
      />
      <ExpenseFields :expense="expense" />
    </template>

    <fieldset>
      <legend class="text-muted-foreground mb-2 text-xs">
        {{ t('expenses.form.billingDay') }}
      </legend>
      <!-- The picker emits `number[] | number | null`; single mode only ever sends the last two. -->
      <DayOfMonthPicker
        :model-value="form.billingDay"
        :multiple="false"
        :aria-label="t('expenses.form.billingDay')"
        data-testid="expense-billing-day"
        @update:model-value="(v) => (form.billingDay = Array.isArray(v) ? null : v)"
      />
    </fieldset>
  </QuickActionSheet>
</template>
