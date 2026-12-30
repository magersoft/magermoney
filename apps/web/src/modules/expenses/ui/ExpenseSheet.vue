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
import type { ExpenseDto } from '@magermoney/contracts';
import {
  amountsHidden,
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
import { isTold } from '@/shared/api/late-answers';
import { SavedBefore, useWriteHold, useRecorded } from '@/shared/forms';
import { formatMoney } from '@/shared/money/format';
import { useDeleteExpense } from '../application/use-expense-mutations';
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
const expense = useExpenseForm({ open: () => props.open });
const { form, invalid, errors, scale, amountLocale } = expense;
/** The first try is saved with other values: `SavedBefore` asks what to do about it. */
const saved = shallowRef<SavedBeforeError>();
const hold = useWriteHold('expense', () => props.open);
const written = useRecorded(hold.told);
const { remove } = useDeleteExpense();
const busy = computed(() => hold.held.value || expense.busy.value);

/** What a new expense is told by once it is written. */
function wordsFor({ name, amount, currency, period }: ExpenseDto): () => string {
  const places = scale.value;
  return () =>
    amountsHidden()
      ? t(`written.${period}Hidden`, { name })
      : t(`written.${period}`, {
          name,
          amount: formatMoney(amount, currency, amountLocale.value, { scale: places }),
        });
}

async function submit() {
  if (busy.value || !expense.check()) return;
  const letGo = hold.take();
  if (!letGo) return;
  saved.value = undefined;
  try {
    const made = await expense.save();
    hold.done();
    emit('done');
    /* What the app has told of cannot be undone from here either: nobody knows what it is now. */
    if (made && !isTold(made))
      written({ parked: false, what: wordsFor(made), undo: () => remove(made) });
  } catch (e) {
    letGo();
    if (hold.leftWith(e)) return;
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
    :busy-label="t('pending.creating')"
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
