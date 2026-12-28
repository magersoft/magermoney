<script setup lang="ts">
/**
 * A new regular expense, written in passing from the «+». It says that it is a
 * regular one in its name, on its button and in a line that sends a one-off
 * purchase where it belongs: the app keeps no spends (ADR 0019), and somebody
 * who came to write down a dinner must see it before saving, not in next
 * month's plan (Q-2). The same expense as an entity of the plan, new or being changed, is a
 * screen — `ExpenseFormPage` — and both write it through `useExpenseForm`.
 */
import { computed, shallowRef } from 'vue';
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
import { SavedBeforeError } from '@/shared/api/idempotency';
import { SavedBefore, useWriteHold } from '@/shared/forms';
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
const { form, invalid, errors, scale, amountLocale } = expense;
/** The first try is saved with other values: `SavedBefore` asks what to do about it. */
const saved = shallowRef<SavedBeforeError>();
const hold = useWriteHold(() => props.open);
const busy = computed(() => hold.held.value || expense.busy.value);

async function submit() {
  if (busy.value || !expense.check()) return;
  const letGo = hold.take();
  if (!letGo) return;
  saved.value = undefined;
  try {
    await expense.save();
    hold.done();
    emit('done');
  } catch (e) {
    letGo();
    if (e instanceof SavedBeforeError) {
      saved.value = e;
      return;
    }
    /* The sheet stays open: a failed save must leave what was typed where it is. */
    hold.told(toast(() => t(errorKeyFor(e, 'expenses.form.saveFailed'))));
  }
}
function openSaved() {
  emit('done');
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

    <SavedBefore
      :failure="saved"
      :to="(made) => `/plan/expenses/${made.id}/edit`"
      @open="openSaved"
      @another="submit"
    />
  </QuickActionSheet>
</template>
