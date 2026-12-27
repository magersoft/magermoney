<script setup lang="ts">
/**
 * The route behind both ways of writing a budget.
 *
 * A new one goes through the wizard (reference slide 16), because picking the
 * categories and giving each a ceiling is the heavy part and a wizard is what
 * makes it one thing at a time. An existing one is a single budget with a name
 * and a limit, so it stays the plain form it always was — five steps to change
 * one number would be a ceremony, not a help.
 *
 * Leaving a half-filled wizard asks first, by the same `LeaveGuard` that is in
 * every form.
 */
import { computed, ref, shallowRef, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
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
  askUnfinished,
  Button,
  FieldPair,
  InputRow,
  MoneyRow,
  revealFirst,
  type AmountLocale,
} from '@magermoney/ui';
import { AppCurrencySelect, useCurrencies } from '@/modules/currencies';
import { todayIso, useDisplayCurrency } from '@/modules/rates';
import { errorKeyFor } from '@/shared/api/error-messages';
import {
  EntityForm,
  FormSection,
  LeaveGuard,
  periodRefused,
  useDraft,
  useEdited,
  useFormCheck,
} from '@/shared/forms';
import { useDeleteBudget, useUpdateBudget } from '../application/use-budget-mutations';
import { BUDGETS_KEY, useBudgets } from '../application/use-budgets';
import BudgetWizard from './BudgetWizard.vue';

const { t, locale } = useI18n();
const currencies = useCurrencies();
const { options: reportingCurrencies } = useDisplayCurrency();
const { dtos } = useBudgets();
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

/* The wizard says when it is carrying something; until it does, leaving is free. */
const dirty = ref(false);
const sending = ref(false);
const page = useTemplateRef<HTMLElement>('page');
/** Set while the wizard's own «done» is navigating, so its exit is not questioned. */
const finished = ref(false);

const draft = useDraft(
  {
    name: '',
    monthlyLimit: '',
    currency: 'EUR',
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

/** A date half written is known only to its control, so the fields are asked first. */
function wizardLeft(): boolean {
  askUnfinished(page.value);
  return dirty.value && !finished.value;
}
/** With others still unsaved the way out asks first, as it does from any started form. */
async function openSaved(id: string, more: boolean) {
  finished.value = !more;
  await draft.leave(`/plan/budgets/${id}/edit`);
}
async function wizardDone() {
  finished.value = true;
  await back();
}

/** Why the server refused the last action. */
const failure = shallowRef<unknown>();
const screen = useTemplateRef('screen');
/* Only a save turns the button; anything under way holds them all. */
const saving = ref(false);
const busy = computed(() => updating.value || removing.value);
async function run(action: () => Promise<unknown>) {
  failure.value = undefined;
  try {
    await action();
    await back();
  } catch (e) {
    if (await periodRefused(e, draft, check)) void screen.value?.toInvalid();
    else failure.value = e;
  }
}
async function submit() {
  if (busy.value || !check()) return;
  saving.value = true;
  await run(() =>
    draft.sendTouched(
      {
        name: form.name.trim(),
        monthlyLimit: form.monthlyLimit,
        currency: form.currency,
        activeFrom: form.activeFrom,
        activeTo: form.activeTo || null,
      },
      (touched) => update(editingId.value!, touched),
    ),
  );
  saving.value = false;
}
function endToday() {
  if (!revealFirst()) return;
  void run(() => update(editingId.value!, { activeTo: todayIso() }));
}
/* Asked again at the answer: amounts may have been hidden while the question stood open. */
function del() {
  if (!revealFirst()) return;
  void run(async () => {
    deleted.value = true;
    await remove(editingId.value!).catch((e: unknown) => {
      deleted.value = false;
      throw e;
    });
  });
}
</script>

<template>
  <!-- One root: the page is a wizard with its leave question beside it, or a form. -->
  <div ref="page" class="contents">
    <BudgetWizard
      v-if="editingId === null"
      @done="wizardDone"
      @cancel="back"
      @open-saved="openSaved"
      @update:dirty="dirty = $event"
      @update:sending="sending = $event"
    />

    <EntityForm
      v-else
      ref="screen"
      :title="t('budgets.form.editTitle')"
      :submit-label="t('budgets.form.save')"
      :draft="draft"
      :busy="saving"
      :error="failure ? t(errorKeyFor(failure, 'budgets.form.saveFailed')) : undefined"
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
          :error="errors.name"
          data-testid="budget-name"
        />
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
            v-model="form.currency"
            variant="pair"
            :label="t('budgets.form.currency')"
            :frequent="reportingCurrencies"
            data-testid="budget-currency"
          />
        </FieldPair>
        <InputRow
          v-model="form.activeFrom"
          :label="t('budgets.form.activeFrom')"
          required
          type="date"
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
          :min="form.activeFrom"
          :invalid-text="t('form.dateUnfinished')"
          :error="errors.activeTo"
          data-testid="budget-active-to"
          @invalid-change="invalid.activeTo = $event"
        />
      </FormSection>

      <template #after>
        <Button
          v-if="!existing?.activeTo"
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

    <LeaveGuard
      v-if="editingId === null"
      :when="wizardLeft"
      :sending="() => sending"
      @away="draft.away"
    />
  </div>
</template>
