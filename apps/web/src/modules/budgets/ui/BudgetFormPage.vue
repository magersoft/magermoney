<script setup lang="ts">
/**
 * A budget as an entity of the plan: `/plan/budgets/new` and
 * `/plan/budgets/:id/edit`. A budget is one category with a ceiling
 * (CONTEXT.md), so a new one asks for these two; the currency and the first day
 * are filled in and can be changed. It has no screen of its own, so saving,
 * ending and deleting all lead back to the Plan.
 */
import { computed, ref, shallowRef, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import type { BudgetDto } from '@magermoney/contracts';
import { Decimal } from '@magermoney/domain';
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
  FieldPair,
  InputRow,
  MoneyRow,
  revealFirst,
  type AmountLocale,
} from '@magermoney/ui';
import { AppCurrencySelect, useCurrencies } from '@/modules/currencies';
import { useDisplayCurrency, useNewRecordCurrency } from '@/modules/rates';
import { deleteErrorKeyFor, errorKeyFor } from '@/shared/api/error-messages';
import {
  EntityForm,
  FormSection,
  periodRefused,
  useDeletionEnd,
  useDraft,
  useEdited,
  useFormCheck,
} from '@/shared/forms';
import {
  useCreateBudget,
  useDeleteBudget,
  useUpdateBudget,
} from '../application/use-budget-mutations';
import { BUDGETS_KEY, useBudgets } from '../application/use-budgets';
import { BUDGET_PALETTE, isCategory } from '../domain/palette';
import CategorySuggestions from './CategorySuggestions.vue';
import { todayIso } from '@/shared/dates/today';

const { t, locale } = useI18n();
const currencies = useCurrencies();
const { options: reportingCurrencies } = useDisplayCurrency();
const { dtos } = useBudgets();
const { create } = useCreateBudget();
const { update, isPending: updating } = useUpdateBudget();
const { remove, isPending: removing } = useDeleteBudget();

const {
  id: editingId,
  record: existing,
  state,
  retry,
  retrying,
} = useEdited(BUDGETS_KEY, (id) => dtos.value.find((b) => b.id === id));
const confirmDelete = ref(false);
/** Deleted from here: the screen is on its way out and does not say «not found» first. */
const deleted = ref(false);

const draft = useDraft(
  'budget',
  {
    name: '',
    monthlyLimit: '',
    currency: '',
    activeFrom: todayIso() as string,
    activeTo: '',
  },
  [['monthlyLimit', 'currency']],
);
const { form, invalid } = draft;
draft.fillFrom(
  () => existing.value,
  (b) => ({
    name: b.name,
    monthlyLimit: b.monthlyLimit,
    currency: b.currency,
    activeFrom: b.activeFrom,
    activeTo: b.activeTo ?? '',
  }),
);
useNewRecordCurrency({
  taken: () => editingId.value !== null || (form.currency !== '' && draft.touched('currency')),
  put: (code) => draft.put({ currency: code }),
});

const suggested = computed(() =>
  BUDGET_PALETTE.map((c) => ({ ...c, name: t(`budgets.palette.${c.key}`) })),
);

const scale = computed(() => currencies.value.find((c) => c.code === form.currency)?.scale ?? 2);
const amountLocale = computed(() => locale.value as AmountLocale);
const { errors, check } = useFormCheck({
  name: () => (form.name.trim() === '' ? t('budgets.form.nameRequired') : undefined),
  limit: () => {
    if (invalid.monthlyLimit) return t('money.checkAmount', { scale: scale.value });
    return form.monthlyLimit !== '' && new Decimal(form.monthlyLimit).greaterThan(0)
      ? undefined
      : t('budgets.form.limitRequired');
  },
  currency: () => (form.currency === '' ? t('form.currencyRequired') : undefined),
  activeFrom: () => {
    if (invalid.activeFrom) return t('form.dateUnfinished');
    return form.activeFrom === '' ? t('form.dateRequired') : undefined;
  },
  activeTo: () => {
    if (invalid.activeTo) return t('form.dateUnfinished');
    return form.activeTo !== '' && form.activeTo < form.activeFrom
      ? t('errors.activePeriodInvalid')
      : undefined;
  },
});
const back = () => draft.leave({ name: 'plan', query: { tab: 'budgets' } });

/** Why the server refused the last action. */
const failure = shallowRef<unknown>();
/** What is not deleted is told in other words than what is not saved. */
const failedToDelete = ref(false);
const problem = computed(() => {
  if (!failure.value) return undefined;
  return failedToDelete.value
    ? t(deleteErrorKeyFor(failure.value, 'offline.deleteFailed'))
    : t(errorKeyFor(failure.value, 'budgets.form.saveFailed'));
});
const screen = useTemplateRef('screen');
/* Only a save turns the button, and `EntityForm` sees to it; anything under way holds them all. */
const busy = computed(() => draft.held.value || updating.value || removing.value);
/** The failure of a save, and not of ending it: only that is asked about in the form. */
const ofSave = shallowRef<unknown>();
async function run(action: () => Promise<unknown>, save = false) {
  failure.value = ofSave.value = undefined;
  failedToDelete.value = false;
  try {
    await action();
    await back();
  } catch (e) {
    if (await periodRefused(e, draft, check)) void screen.value?.toInvalid();
    else {
      failure.value = e;
      if (save) ofSave.value = e;
    }
  }
}
async function submit() {
  if (busy.value || !check()) return;
  const input = {
    name: form.name.trim(),
    monthlyLimit: form.monthlyLimit,
    currency: form.currency,
    activeFrom: form.activeFrom,
    activeTo: form.activeTo || null,
  };
  const id = editingId.value;
  await run(
    () =>
      id !== null
        ? draft.sendTouched(input, (touched, seen) => update(id, touched, seen))
        : draft.send(() =>
            create({
              ...input,
              icon: suggested.value.find((c) => isCategory(c, form.name))?.emoji ?? null,
            }),
          ),
    true,
  );
}
/** What has not started has no day of its own to end on: it is moved or deleted. */
const canEnd = computed(
  () => !!existing.value && !existing.value.activeTo && existing.value.activeFrom <= todayIso(),
);
/* Ended elsewhere meanwhile: the form shows that day, and the words above the button say why. */
const endOver = (seen: BudgetDto) => update(seen.id, { activeTo: todayIso() }, seen);
function endToday() {
  if (!revealFirst()) return;
  const seen = existing.value;
  if (seen) void run(() => endOver(seen));
}
const deletion = useDeletionEnd('budget', back);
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
    :title="editingId ? t('budgets.form.editTitle') : t('budgets.form.createTitle')"
    :submit-label="editingId ? t('budgets.form.save') : t('budgets.form.create')"
    :draft="draft"
    :error="problem"
    :failure="ofSave"
    :saved-at="(id) => `/plan/budgets/${id}/edit`"
    :state="deleted ? 'ready' : state"
    :retrying="retrying"
    :problem="t('budgets.error.title')"
    :missing="t('budgets.form.notFound')"
    data-testid="budget-form"
    @submit="submit"
    @retry="retry"
  >
    <FormSection>
      <InputRow
        v-model="form.name"
        :label="t('budgets.form.name')"
        required
        maxlength="60"
        :placeholder="editingId ? undefined : t('budgets.form.nameHint')"
        :error="errors.name"
        data-testid="budget-name"
      />
      <CategorySuggestions v-if="!editingId" v-model="form.name" :categories="suggested" />
      <FieldPair>
        <MoneyRow
          v-model="form.monthlyLimit"
          :label="t('budgets.form.limit')"
          required
          :currency="form.currency"
          :scale="scale"
          :locale="amountLocale"
          :invalid-text="t('money.checkAmount', { scale })"
          :error="errors.limit"
          data-testid="budget-limit"
          @invalid-change="invalid.monthlyLimit = $event"
        />
        <AppCurrencySelect
          variant="pair"
          :model-value="form.currency"
          :label="t('budgets.form.currency')"
          :frequent="reportingCurrencies"
          :error="errors.currency"
          data-testid="budget-currency"
          @pick="form.currency = $event"
        />
      </FieldPair>
      <InputRow
        v-model="form.activeFrom"
        :label="t('budgets.form.activeFrom')"
        required
        type="date"
        :empty-text="t('form.dateEmpty')"
        :invalid-text="t('form.dateUnfinished')"
        :error="errors.activeFrom"
        data-testid="budget-active-from"
        @invalid-change="invalid.activeFrom = $event"
      />
      <InputRow
        v-model="form.activeTo"
        :label="t('budgets.form.activeTo')"
        :optional="t('form.optional')"
        type="date"
        :empty-text="t('form.dateEmpty')"
        :clear-label="t('form.dateClear')"
        :min="form.activeFrom"
        :invalid-text="t('form.dateUnfinished')"
        :error="errors.activeTo"
        data-testid="budget-active-to"
        @invalid-change="invalid.activeTo = $event"
      />
    </FormSection>

    <template v-if="editingId" #after>
      <Button
        v-if="canEnd"
        type="button"
        variant="outline"
        class="min-h-11 w-full"
        :disabled="busy"
        data-testid="budget-end"
        @click="endToday"
      >
        {{ t('budgets.form.endToday') }}
      </Button>
      <Button
        type="button"
        variant="ghost"
        class="text-destructive min-h-11 w-full"
        :disabled="busy"
        data-testid="budget-delete"
        @click="confirmDelete = revealFirst()"
      >
        {{ t('budgets.form.delete') }}
      </Button>
      <AlertDialog v-model:open="confirmDelete">
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{{ t('budgets.form.deleteTitle') }}</AlertDialogTitle>
            <AlertDialogDescription>{{ t('budgets.form.deleteBody') }}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{{ t('budgets.form.cancel') }}</AlertDialogCancel>
            <AlertDialogAction data-testid="budget-delete-confirm" @click="del">
              {{ t('budgets.form.delete') }}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </template>

    <template #missing>
      <Button as-child variant="outline" class="min-h-11 self-start">
        <RouterLink
          :to="{ path: '/plan', query: { tab: 'budgets' } }"
          data-testid="budget-back-link"
        >
          {{ t('budgets.title') }}
        </RouterLink>
      </Button>
    </template>
  </EntityForm>
</template>
