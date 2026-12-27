<script setup lang="ts">
/**
 * A new regular expense, written in passing from the «+». It says that it is a
 * regular one in its name, on its button and in a line that sends a one-off
 * purchase where it belongs: the app keeps no spends (ADR 0019), and somebody
 * who came to write down a dinner must see it before saving, not in next
 * month's plan (Q-2). The same expense as an entity of the plan, new or being changed, is a
 * screen — `ExpenseFormPage` — and both write it through `useExpenseForm`.
 */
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
const { form, invalid, errors, scale, amountLocale, busy } = expense;

async function submit() {
  if (!expense.check()) return;
  try {
    await expense.save();
    emit('done');
  } catch (e) {
    /* The sheet stays open: a failed save must leave what was typed where it is. */
    toast(() => t(errorKeyFor(e, 'expenses.form.saveFailed')));
  }
}
</script>

<template>
  <QuickActionSheet
    :open="props.open"
    :title="t('expenses.form.quickTitle')"
    :description="t('expenses.form.quickLead')"
    :amount="form.amount"
    :amount-label="t('expenses.form.amount')"
    :amount-error="errors.amount ?? errors.currency"
    :amount-invalid-text="t('money.checkAmount', { scale })"
    :code="form.currency"
    :scale="scale"
    :locale="amountLocale"
    :types="props.types"
    :type="props.type"
    :type-label="t('quick.type')"
    :confirm-label="t('expenses.form.quickCreate')"
    :close-label="t('expenses.form.cancel')"
    :busy="busy"
    :held-by="online ? undefined : t('form.offline')"
    data-testid="expense-form"
    @update:open="emit('update:open', $event)"
    @update:amount="form.amount = $event"
    @update:type="emit('update:type', $event)"
    @amount-invalid-change="invalid.amount = $event"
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
        :placeholder="t('expenses.form.nameExample')"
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
