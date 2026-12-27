<script setup lang="ts">
/**
 * Writing a goal down, and changing one: a name, the amount, the currency it is
 * counted in, and, optionally, a date it is wanted by and the accounts it is
 * saved on.
 *
 * What the goal holds is not a field: it is what is on those accounts (ADR
 * 0003). A new goal takes its accounts with it in one request. Of a goal that
 * exists they are changed on its own screen, where each of them is seen.
 */
import { computed, shallowRef, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { FieldPair, InputRow, MoneyRow, useToast, type AmountLocale } from '@magermoney/ui';
import { AppCurrencySelect, useCurrencies } from '@/modules/currencies';
import { useAccounts } from '@/modules/accounts';
import { useNewRecordCurrency } from '@/modules/rates';
import { Decimal, isMarkEmoji, type MarkColor } from '@magermoney/domain';
import { ApiError } from '@/shared/api/client';
import { errorKeyFor } from '@/shared/api/error-messages';
import MarkField from '@/shared/marks/MarkField.vue';
import { EntityForm, FormSection, useDraft, useEdited, useFormCheck } from '@/shared/forms';
import { useCreateGoal, useUpdateGoal } from '../application/use-goal-mutations';
import { GOALS_KEY, useGoals } from '../application/use-goals';
import FundingField from './FundingField.vue';

const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);
const { toast } = useToast();
const { dtos } = useGoals();
const { create, isPending: creating } = useCreateGoal();
const { update, isPending: updating } = useUpdateGoal();

const {
  id: editingId,
  record: existing,
  state,
  retry,
  retrying,
} = useEdited(GOALS_KEY, (id) => dtos.value.find((g) => g.id === id && g.archivedAt === null));

const draft = useDraft(
  {
    name: '',
    icon: null as string | null,
    color: null as MarkColor | null,
    targetAmount: '',
    currency: '',
    targetDate: '',
    accountIds: [] as string[],
  },
  [['targetAmount', 'currency']],
);
const { form, invalid } = draft;
draft.fillFrom(
  () => existing.value,
  (g) => ({
    name: g.name,
    /* An icon from before the emoji rule would be refused on save; it reads as none. */
    icon: g.icon !== null && isMarkEmoji(g.icon) ? g.icon : null,
    color: g.color,
    targetAmount: g.targetAmount,
    currency: g.currency,
    targetDate: g.targetDate ?? '',
  }),
);
useNewRecordCurrency({
  taken: () => editingId.value !== null || (form.currency !== '' && draft.touched('currency')),
  put: (code) => draft.put({ currency: code }),
});
const currencies = useCurrencies();
const scale = computed(() => currencies.value.find((c) => c.code === form.currency)?.scale ?? 2);

const isPending = computed(() => creating.value || updating.value);
const { errors, check } = useFormCheck({
  name: () => (form.name.trim() === '' ? t('goals.form.nameRequired') : undefined),
  target: () => {
    if (invalid.targetAmount) return t('money.checkAmount', { scale: scale.value });
    return form.targetAmount !== '' && new Decimal(form.targetAmount).gt(0)
      ? undefined
      : t('goals.form.targetPositive');
  },
  /* Only before the currency list has arrived: there is nothing to send yet. */
  currency: () => (form.currency === '' ? t('form.currencyRequired') : undefined),
  date: () => (invalid.targetDate ? t('form.dateUnfinished') : undefined),
});

/** Why the server refused the last save. */
const failure = shallowRef<unknown>();
const page = useTemplateRef('page');

const { accounts, isLoaded: accountsLoaded } = useAccounts();
/** One deleted meanwhile is nothing to link, and nothing to ask the person about. */
const chosen = computed(() =>
  accountsLoaded.value
    ? form.accountIds.filter((id) => accounts.value.some((a) => a.id === id))
    : form.accountIds,
);
/**
 * Which of the chosen accounts the server would not take, once it has said so.
 * Only then: an account may also stand as taken by this very goal, whose answer
 * was lost on the way, and that save has to be let through again.
 */
const notFree = computed(() => {
  const e = failure.value;
  if (!(e instanceof ApiError && /^account_(already_linked|archived)$/.test(e.code))) return;
  const names = accounts.value
    .filter((a) => chosen.value.includes(a.id) && (a.goalId !== null || a.archivedAt !== null))
    .map((a) => (locale.value === 'ru' ? `«${a.name}»` : `“${a.name}”`));
  return names.length > 0
    ? t('goals.form.accountsNotFree', { names: names.join(', ') }, names.length)
    : undefined;
});
async function submit() {
  failure.value = undefined;
  if (!check()) return;
  const input = {
    name: form.name.trim(),
    icon: form.icon,
    color: form.color,
    targetAmount: form.targetAmount,
    currency: form.currency,
    targetDate: form.targetDate === '' ? null : form.targetDate,
  };
  try {
    const id = editingId.value;
    const saved = id
      ? await draft.sendTouched(input, (touched) => update(id, touched))
      : await draft.send(() => create({ ...input, accountIds: chosen.value }));
    /* Nothing touched, nothing written: nothing to say. */
    if (saved) toast.success(id ? t('goals.form.saved') : t('goals.form.created'));
    await draft.leave({ name: 'goal', params: { id: saved?.id ?? id } });
  } catch (e) {
    failure.value = e;
    if (notFree.value) await page.value?.toInvalid();
  }
}
</script>

<template>
  <EntityForm
    ref="page"
    :title="editingId ? t('goals.form.editTitle') : t('goals.form.newTitle')"
    :submit-label="editingId ? t('goals.form.save') : t('goals.form.create')"
    :draft="draft"
    :busy="isPending"
    :error="failure ? t(errorKeyFor(failure, 'goals.form.saveFailed')) : undefined"
    :state="state"
    :retrying="retrying"
    :problem="t('goals.error.title')"
    :missing="t('goals.form.missing')"
    data-testid="goal-form"
    @submit="submit"
    @retry="retry"
  >
    <FormSection>
      <!-- The disc beside the name it is drawn from: its initial is the name's first letter. -->
      <div class="flex flex-wrap items-start gap-3">
        <MarkField v-model:emoji="form.icon" v-model:color="form.color" :name="form.name" />
        <InputRow
          v-model="form.name"
          :label="t('goals.form.name')"
          required
          maxlength="60"
          :placeholder="t('goals.form.namePlaceholder')"
          :error="errors.name"
          class="min-w-0 flex-[1_1_10rem]"
          data-testid="goal-name"
        />
      </div>
      <FieldPair>
        <MoneyRow
          v-model="form.targetAmount"
          :label="t('goals.form.target')"
          required
          :currency="form.currency"
          :scale="scale"
          :locale="amountLocale"
          :invalid-text="t('money.checkAmount', { scale })"
          :error="errors.target"
          data-testid="goal-target"
          @invalid-change="invalid.targetAmount = $event"
        />
        <AppCurrencySelect
          variant="pair"
          :model-value="form.currency"
          :label="t('goals.form.currency')"
          :error="errors.currency"
          data-testid="goal-currency"
          @pick="form.currency = $event"
        />
      </FieldPair>
      <InputRow
        v-model="form.targetDate"
        :label="t('goals.form.by')"
        :optional="t('form.optional')"
        type="date"
        :invalid-text="t('form.dateUnfinished')"
        :error="errors.date"
        data-testid="goal-date"
        @invalid-change="invalid.targetDate = $event"
      />
      <FundingField
        v-if="!editingId"
        v-model="form.accountIds"
        :error="notFree"
        data-testid="goal-accounts"
      />
    </FormSection>
  </EntityForm>
</template>
