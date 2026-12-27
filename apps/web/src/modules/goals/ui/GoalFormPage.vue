<script setup lang="ts">
/**
 * Writing a goal down, and changing one. Four fields and no ceremony: a name,
 * the amount, the currency it is counted in, and — optionally — a date it is
 * wanted by.
 *
 * What the goal holds is not here, and cannot be: it is the accounts linked to
 * it, which are chosen on the goal's own screen once it exists (ADR 0003).
 */
import { computed, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { FieldPair, InputRow, MoneyRow, useToast, type AmountLocale } from '@magermoney/ui';
import { AppCurrencySelect, useCurrencies } from '@/modules/currencies';
import { useDisplayCurrency } from '@/modules/rates';
import { Decimal, isMarkEmoji, type MarkColor } from '@magermoney/domain';
import { errorKeyFor } from '@/shared/api/error-messages';
import MarkField from '@/shared/marks/MarkField.vue';
import { EntityForm, FormSection, useEdited, useFormCheck } from '@/shared/forms';
import { useCreateGoal, useUpdateGoal } from '../application/use-goal-mutations';
import { GOALS_KEY, useGoals } from '../application/use-goals';

const router = useRouter();
const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);
const { toast } = useToast();
const { current } = useDisplayCurrency();
const { dtos } = useGoals();
const { create, isPending: creating } = useCreateGoal();
const { update, isPending: updating } = useUpdateGoal();

const {
  id: editingId,
  record: existing,
  state,
  retry,
  retrying,
} = useEdited(GOALS_KEY, (id) => dtos.value.find((g) => g.id === id));

const form = reactive({
  name: '',
  icon: null as string | null,
  color: null as MarkColor | null,
  targetAmount: '',
  currency: current.value,
  targetDate: '',
});
const currencies = useCurrencies();
const scale = computed(() => currencies.value.find((c) => c.code === form.currency)?.scale ?? 2);
const draftInvalid = ref(false);

watch(
  existing,
  (g) => {
    if (!g) return;
    form.name = g.name;
    /* An icon from before the emoji rule would be refused on save; it reads as none. */
    form.icon = g.icon !== null && isMarkEmoji(g.icon) ? g.icon : null;
    form.color = g.color;
    form.targetAmount = g.targetAmount;
    form.currency = g.currency;
    form.targetDate = g.targetDate ?? '';
  },
  { immediate: true },
);

const isPending = computed(() => creating.value || updating.value);
const { errors, check } = useFormCheck({
  name: () => (form.name.trim() === '' ? t('goals.form.nameRequired') : undefined),
  target: () => {
    if (draftInvalid.value) return t('money.checkAmount', { scale: scale.value });
    return form.targetAmount !== '' && new Decimal(form.targetAmount).gt(0)
      ? undefined
      : t('goals.form.targetPositive');
  },
});

/** Why the server refused the last save. */
const failure = ref('');
async function submit() {
  failure.value = '';
  if (!check()) return;
  const targetAmount = form.targetAmount;
  const input = {
    name: form.name.trim(),
    icon: form.icon,
    color: form.color,
    currency: form.currency,
    targetDate: form.targetDate === '' ? null : form.targetDate,
  };
  try {
    const saved = editingId.value
      ? await update(editingId.value, {
          ...input,
          ...(targetAmount === existing.value?.targetAmount ? {} : { targetAmount }),
        })
      : await create({ ...input, targetAmount });
    toast.success(editingId.value ? t('goals.form.saved') : t('goals.form.created'));
    await router.replace({ name: 'goal', params: { id: saved.id } });
  } catch (e) {
    failure.value = t(errorKeyFor(e, 'goals.form.saveFailed'));
  }
}
</script>

<template>
  <EntityForm
    :title="editingId ? t('goals.form.editTitle') : t('goals.form.newTitle')"
    :submit-label="editingId ? t('goals.form.save') : t('goals.form.create')"
    :busy="isPending"
    :error="failure"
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
        <MarkField
          v-model:emoji="form.icon"
          v-model:color="form.color"
          :name="form.name"
          class="mt-1.5"
        />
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
          @invalid-change="draftInvalid = $event"
        />
        <AppCurrencySelect
          v-model="form.currency"
          variant="pair"
          :label="t('goals.form.currency')"
          data-testid="goal-currency"
        />
      </FieldPair>
      <InputRow
        v-model="form.targetDate"
        :label="t('goals.form.by')"
        :optional="t('form.optional')"
        type="date"
        data-testid="goal-date"
      />
    </FormSection>
  </EntityForm>
</template>
