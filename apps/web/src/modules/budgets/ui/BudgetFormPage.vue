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
 * Leaving a half-filled wizard asks first, and the ask is on the navigation
 * itself, so the browser's own Back is covered as well as the button.
 */
import { computed, onUnmounted, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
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
import { todayIso, useDisplayCurrency } from '@/modules/rates';
import { errorKeyFor } from '@/shared/api/error-messages';
import { EntityForm, FormSection, useEdited, useFormCheck } from '@/shared/forms';
import { useDeleteBudget, useUpdateBudget } from '../application/use-budget-mutations';
import { BUDGETS_KEY, useBudgets } from '../application/use-budgets';
import BudgetWizard from './BudgetWizard.vue';

const router = useRouter();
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

/* The wizard says when it is carrying something; until it does, leaving is free. */
const dirty = ref(false);
const confirmLeave = ref(false);
const leaving = ref<((go: boolean) => void) | null>(null);
/** Set while the wizard's own «done» is navigating, so its exit is not questioned. */
const finished = ref(false);

const form = reactive({
  name: '',
  monthlyLimit: '',
  currency: 'EUR',
  activeFrom: todayIso(),
  activeTo: '',
});
watch(
  existing,
  (b) => {
    if (!b) return;
    Object.assign(form, {
      name: b.name,
      monthlyLimit: b.monthlyLimit,
      currency: b.currency,
      activeFrom: b.activeFrom,
      activeTo: b.activeTo ?? '',
    });
  },
  { immediate: true },
);

const scale = computed(() => currencies.value.find((c) => c.code === form.currency)?.scale ?? 2);
const amountLocale = computed(() => locale.value as AmountLocale);
const limitInvalid = ref(false);
const { errors, check } = useFormCheck({
  name: () => (form.name.trim() === '' ? t('budgets.form.nameRequired') : undefined),
  limit: () => {
    if (limitInvalid.value) return t('money.checkAmount', { scale: scale.value });
    return form.monthlyLimit !== '' && new Decimal(form.monthlyLimit).greaterThan(0)
      ? undefined
      : t('budgets.form.limitRequired');
  },
  activeFrom: () => (form.activeFrom === '' ? t('form.dateRequired') : undefined),
  activeTo: () =>
    form.activeTo !== '' && form.activeTo < form.activeFrom
      ? t('errors.activePeriodInvalid')
      : undefined,
});
const back = () => router.replace({ name: 'plan', query: { tab: 'budgets' } });

/*
 * On the router rather than in the component: `onBeforeRouteLeave` only fires
 * for the component the route itself resolved to, and this one is reached
 * through the async wrapper every routed screen here uses. A global guard,
 * dropped when the screen goes, holds for every way out — the button, the
 * navigation, the browser's own Back.
 */
const stopGuard = router.beforeEach((_to, _from, next) => {
  if (editingId.value !== null || finished.value || !dirty.value) {
    next();
    return;
  }
  leaving.value = (go: boolean) => next(go ? undefined : false);
  confirmLeave.value = true;
});
onUnmounted(stopGuard);
/* Vue Router wants an answer either way: a guard left unanswered freezes the app. */
function answer(go: boolean) {
  confirmLeave.value = false;
  const decide = leaving.value;
  leaving.value = null;
  decide?.(go);
}
const leave = () => answer(true);
const stay = () => answer(false);
async function wizardDone() {
  finished.value = true;
  await back();
}

/** Why the server refused the last action. */
const failure = ref('');
/* Only a save turns the button; anything under way holds them all. */
const saving = ref(false);
const busy = computed(() => updating.value || removing.value);
async function run(action: () => Promise<unknown>) {
  failure.value = '';
  try {
    await action();
    await back();
  } catch (e) {
    failure.value = t(errorKeyFor(e, 'budgets.form.saveFailed'));
  }
}
async function submit() {
  if (busy.value || !check()) return;
  saving.value = true;
  await run(() =>
    update(editingId.value!, {
      name: form.name.trim(),
      ...(form.monthlyLimit === existing.value?.monthlyLimit
        ? {}
        : { monthlyLimit: form.monthlyLimit }),
      currency: form.currency,
      activeFrom: form.activeFrom,
      activeTo: form.activeTo || null,
    }),
  );
  saving.value = false;
}
function endToday() {
  if (!revealFirst()) return;
  void run(() => update(editingId.value!, { activeTo: todayIso() }));
}
const del = () => void run(() => remove(editingId.value!));
</script>

<template>
  <!-- One root: the page is a wizard, a form or a sentence, and the leave
       dialog stands beside whichever it is. -->
  <div class="contents">
    <BudgetWizard
      v-if="editingId === null"
      @done="wizardDone"
      @cancel="back"
      @update:dirty="dirty = $event"
    />

    <EntityForm
      v-else
      :title="t('budgets.form.editTitle')"
      :submit-label="t('budgets.form.save')"
      :busy="saving"
      :error="failure"
      :state="state"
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
            @invalid-change="limitInvalid = $event"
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
          :error="errors.activeFrom"
          data-testid="budget-active-from"
        />
        <InputRow
          v-model="form.activeTo"
          :label="t('budgets.form.activeTo')"
          :optional="t('form.optional')"
          type="date"
          :min="form.activeFrom"
          :error="errors.activeTo"
          data-testid="budget-active-to"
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

    <AlertDialog v-model:open="confirmLeave">
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{{ t('budgets.wizard.leaveTitle') }}</AlertDialogTitle>
          <AlertDialogDescription>{{ t('budgets.wizard.leaveBody') }}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel data-testid="budget-stay" @click="stay">
            {{ t('budgets.wizard.stay') }}
          </AlertDialogCancel>
          <AlertDialogAction data-testid="budget-leave" @click="leave">
            {{ t('budgets.wizard.leave') }}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>
</template>
