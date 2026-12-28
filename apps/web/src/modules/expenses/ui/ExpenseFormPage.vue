<script setup lang="ts">
/**
 * A regular expense as an entity of the plan: `/plan/expenses/new` and
 * `/plan/expenses/:id/edit`. An expense has no screen of its own, so saving,
 * ending and deleting all lead back to the Plan.
 */
import { computed, ref, shallowRef, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  DayOfMonthPicker,
  FieldPair,
  InputRow,
  MoneyRow,
  revealFirst,
} from '@magermoney/ui';
import { AppCurrencySelect } from '@/modules/currencies';
import { deleteErrorKeyFor, errorKeyFor } from '@/shared/api/error-messages';
import { EntityForm, FormSection, periodRefused, useDeletionEnd, useEdited } from '@/shared/forms';
import { useDeleteExpense, useUpdateExpense } from '../application/use-expense-mutations';
import { EXPENSES_KEY, useExpenses } from '../application/use-expenses';
import ExpenseFields from './ExpenseFields.vue';
import { useExpenseForm } from './use-expense-form';
import { todayIso } from '@/shared/dates/today';

const { t } = useI18n();
const { dtos } = useExpenses();
const {
  id: editingId,
  record: existing,
  state,
  retry,
  retrying,
} = useEdited(EXPENSES_KEY, (id) => dtos.value.find((e) => e.id === id));
const expense = useExpenseForm({ id: editingId, record: existing });
const { form, invalid, errors, scale, amountLocale, busy: saving } = expense;
const { update, isPending: ending } = useUpdateExpense();
const { remove, isPending: removing } = useDeleteExpense();
/* Only a save turns the button; anything under way holds them all. */
const busy = computed(() => saving.value || ending.value || removing.value);

/** Why the server refused the last action. */
const failure = shallowRef<unknown>();
/** What is not deleted is told in other words than what is not saved. */
const failedToDelete = ref(false);
const problem = computed(() => {
  if (!failure.value) return undefined;
  return failedToDelete.value
    ? t(deleteErrorKeyFor(failure.value, 'expenses.form.deleteFailed'))
    : t(errorKeyFor(failure.value, 'expenses.form.saveFailed'));
});
const screen = useTemplateRef('screen');
const EXPENSES = { name: 'plan', query: { tab: 'expenses' } };
/** The failure of a save, and not of ending it: only that is asked about in the form. */
const ofSave = shallowRef<unknown>();
async function run(action: () => Promise<unknown>, save = false) {
  failure.value = ofSave.value = undefined;
  failedToDelete.value = false;
  try {
    await action();
    await expense.draft.leave(EXPENSES);
  } catch (e) {
    if (await periodRefused(e, expense.draft, expense.check)) void screen.value?.toInvalid();
    else {
      failure.value = e;
      if (save) ofSave.value = e;
    }
  }
}
function submit() {
  if (!busy.value && expense.check()) void run(expense.save, true);
}
/** What has not started has no day of its own to end on: it is moved or deleted. */
const canEnd = computed(
  () => !!existing.value && !existing.value.activeTo && existing.value.activeFrom <= todayIso(),
);
function endToday() {
  if (!revealFirst()) return;
  const seen = existing.value;
  if (seen) void run(() => update(seen.id, { activeTo: todayIso() }, seen));
}
const confirmDelete = ref(false);
/** Deleted from here: the screen is on its way out and does not say «not found» first. */
const deleted = ref(false);
const deletion = useDeletionEnd('expense', () => expense.draft.leave(EXPENSES));
/* Asked again at the answer: amounts may have been hidden while the question stood open. */
function del() {
  if (!revealFirst()) return;
  failure.value = undefined;
  deleted.value = true;
  void deletion(() => remove(editingId.value!), {
    failed(e) {
      deleted.value = false;
      failedToDelete.value = true;
      failure.value = e;
      return () => {
        if (failure.value === e) failure.value = undefined;
      };
    },
  });
}
</script>

<template>
  <EntityForm
    ref="screen"
    :title="editingId ? t('expenses.form.editTitle') : t('expenses.form.createTitle')"
    :submit-label="editingId ? t('expenses.form.save') : t('expenses.form.create')"
    :draft="expense.draft"
    :busy="saving"
    :error="problem"
    :failure="ofSave"
    :says="expense.says"
    :saved-at="(id) => `/plan/expenses/${id}/edit`"
    :state="deleted ? 'ready' : state"
    :retrying="retrying"
    :problem="t('expenses.error.title')"
    :missing="t('expenses.form.notFound')"
    data-testid="expense-form"
    @submit="submit"
    @retry="retry"
  >
    <FormSection>
      <InputRow
        v-model="form.name"
        :label="t('expenses.form.name')"
        required
        :error="errors.name"
        maxlength="80"
        data-testid="expense-name"
      />
      <FieldPair>
        <MoneyRow
          v-model="form.amount"
          :label="t('expenses.form.amount')"
          required
          :currency="form.currency"
          :scale="scale"
          :locale="amountLocale"
          :invalid-text="t('money.checkAmount', { scale })"
          :error="errors.amount"
          data-testid="expense-amount"
          @invalid-change="invalid.amount = $event"
        />
        <AppCurrencySelect
          variant="pair"
          :model-value="form.currency"
          :label="t('expenses.form.currency')"
          :error="errors.currency"
          data-testid="expense-currency"
          @pick="form.currency = $event"
        />
      </FieldPair>
      <ExpenseFields :expense="expense" />
    </FormSection>

    <FormSection :title="t('expenses.form.billingDay')">
      <!-- The picker emits `number[] | number | null`; single mode only ever sends the last two. -->
      <DayOfMonthPicker
        :model-value="form.billingDay"
        :multiple="false"
        :aria-label="t('expenses.form.billingDay')"
        data-testid="expense-billing-day"
        @update:model-value="(v) => (form.billingDay = Array.isArray(v) ? null : v)"
      />
    </FormSection>

    <template v-if="editingId" #after>
      <Button
        v-if="canEnd"
        type="button"
        variant="outline"
        class="min-h-11 w-full"
        :disabled="busy"
        data-testid="expense-end"
        @click="endToday"
      >
        {{ t('expenses.form.endToday') }}
      </Button>
      <Button
        type="button"
        variant="ghost"
        class="text-destructive min-h-11 w-full"
        :disabled="busy"
        data-testid="expense-delete"
        @click="confirmDelete = revealFirst()"
      >
        {{ t('expenses.form.delete') }}
      </Button>
      <AlertDialog v-model:open="confirmDelete">
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{{ t('expenses.form.deleteTitle') }}</AlertDialogTitle>
            <AlertDialogDescription>{{ t('expenses.form.deleteBody') }}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{{ t('expenses.form.cancel') }}</AlertDialogCancel>
            <AlertDialogAction data-testid="expense-delete-confirm" @click="del">
              {{ t('expenses.form.delete') }}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </template>

    <template #missing>
      <Button as-child variant="outline" class="min-h-11 self-start">
        <RouterLink :to="{ path: '/plan', query: { tab: 'expenses' } }" data-testid="expense-back">
          {{ t('expenses.title') }}
        </RouterLink>
      </Button>
    </template>
  </EntityForm>
</template>
