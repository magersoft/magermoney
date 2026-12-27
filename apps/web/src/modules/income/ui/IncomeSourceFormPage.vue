<script setup lang="ts">
/**
 * An Income source, new or being changed. Gross is monthly; tax and commission
 * are typed as percentages and travel as fractions; the net between them is the
 * domain's own `netMonthly`, so the preview and the dashboard cannot disagree.
 *
 * A saved source goes to its own screen.
 */
import { computed, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { Decimal, Money, netMonthly } from '@magermoney/domain';
import {
  amountsHidden,
  DayOfMonthPicker,
  FieldPair,
  InputRow,
  MoneyRow,
  PercentRow,
  SelectRow,
  SwitchRow,
  type AmountLocale,
} from '@magermoney/ui';
import { useAccounts } from '@/modules/accounts';
import { AppCurrencySelect, useCurrencies, useCurrencyRegistry } from '@/modules/currencies';
import { todayIso, useDisplayCurrency } from '@/modules/rates';
import { errorKeyFor } from '@/shared/api/error-messages';
import { EntityForm, FormSection, useEdited, useFormCheck } from '@/shared/forms';
import { formatOwnMoney } from '@/shared/money/format';
import { INCOME_SOURCES_KEY, useIncomeSources } from '../application/use-income-sources';
import {
  useCreateIncomeSource,
  useUpdateIncomeSource,
} from '../application/use-income-source-mutations';

const router = useRouter();
const { t, locale } = useI18n();
const currencies = useCurrencies();
const registry = useCurrencyRegistry();
const { accounts } = useAccounts();
const { dtos } = useIncomeSources();
const {
  id: editingId,
  record: existing,
  state,
  retry,
  retrying,
} = useEdited(INCOME_SOURCES_KEY, (id) => dtos.value.find((source) => source.id === id));
const { create, isPending: creating } = useCreateIncomeSource();
const { update, isPending: updating } = useUpdateIncomeSource();

const NO_ACCOUNT = '';
const form = reactive({
  name: '',
  grossAmount: '',
  currency: '',
  taxRate: '0',
  commissionRate: '0',
  payDays: [] as number[],
  isPrimary: false,
  activeFrom: todayIso(),
  activeTo: '',
  defaultAccountId: NO_ACCOUNT,
});
/** The field is the person's, or the edited row's, from the first time either sets it. */
const currencyPicked = ref(false);
watch(
  existing,
  (s) => {
    if (!s) return;
    currencyPicked.value = true;
    Object.assign(form, {
      name: s.name,
      grossAmount: s.grossAmount,
      currency: s.currency,
      taxRate: s.taxRate,
      commissionRate: s.commissionRate,
      payDays: [...s.payDays],
      isPrimary: s.isPrimary,
      activeFrom: s.activeFrom,
      activeTo: s.activeTo ?? '',
      defaultAccountId: s.defaultAccountId ?? NO_ACCOUNT,
    });
  },
  { immediate: true },
);

/** The same default-currency rule every form in the app follows. */
const { current: displayCurrency } = useDisplayCurrency();
const defaultCurrency = computed(() => {
  const list = currencies.value.map((c) => c.code);
  if (list.length === 0) return '';
  return list.includes(displayCurrency.value) ? displayCurrency.value : list[0]!;
});
watch(
  defaultCurrency,
  (code) => {
    if (code !== '' && !currencyPicked.value) form.currency = code;
  },
  { immediate: true },
);

function pickCurrency(code: string) {
  form.currency = code;
  currencyPicked.value = true;
}

const amountLocale = computed(() => locale.value as AmountLocale);
const scale = computed(() => currencies.value.find((c) => c.code === form.currency)?.scale ?? 2);
const busy = computed(() => creating.value || updating.value);
const accountOptions = computed(() => [
  { value: NO_ACCOUNT, label: t('income.form.noAccount') },
  ...accounts.value
    .filter((a) => a.archivedAt === null)
    .map((a) => ({ value: a.id, label: `${a.name} · ${a.currency}` })),
]);

const invalid = reactive({ gross: false, tax: false, commission: false });
const { errors, check } = useFormCheck({
  name: () => (form.name.trim() === '' ? t('income.form.nameRequired') : undefined),
  gross: () => (invalid.gross ? t('money.checkAmount', { scale: scale.value }) : undefined),
  currency: () => (form.currency === '' ? t('form.currencyRequired') : undefined),
  tax: () => (invalid.tax ? t('errors.rateOutOfRange') : undefined),
  commission: () => (invalid.commission ? t('errors.rateOutOfRange') : undefined),
  activeFrom: () => (form.activeFrom === '' ? t('form.dateRequired') : undefined),
  activeTo: () =>
    form.activeTo !== '' && form.activeTo < form.activeFrom
      ? t('errors.activePeriodInvalid')
      : undefined,
});

/** Not worked out from what is not an amount, nor while amounts are hidden. */
const net = computed(() => {
  if (amountsHidden() || form.grossAmount === '' || Object.values(invalid).includes(true))
    return null;
  const currency = registry.value
    .get(form.currency)
    .unwrapOr({ code: form.currency, kind: 'fiat' as const, scale: scale.value });
  return netMonthly({
    grossAmount: Money.of(form.grossAmount, currency),
    taxRate: new Decimal(form.taxRate),
    commissionRate: new Decimal(form.commissionRate),
  });
});
const netText = computed(() => (net.value ? formatOwnMoney(net.value, amountLocale.value) : '—'));

/** Why the server refused the last save. */
const failure = ref('');
async function submit() {
  failure.value = '';
  if (!check()) return;
  const input = {
    name: form.name.trim(),
    grossAmount: form.grossAmount === '' ? '0' : form.grossAmount,
    currency: form.currency,
    taxRate: form.taxRate,
    commissionRate: form.commissionRate,
    payDays: form.payDays,
    isPrimary: form.isPrimary,
    activeFrom: form.activeFrom,
    activeTo: form.activeTo || null,
    defaultAccountId: form.defaultAccountId || null,
  };
  try {
    const { grossAmount, ...details } = input;
    const saved = editingId.value
      ? await update(editingId.value, grossAmount === existing.value?.grossAmount ? details : input)
      : await create(input);
    await router.replace(`/plan/income/${saved.id}`);
  } catch (e) {
    failure.value = t(errorKeyFor(e, 'income.form.saveFailed'));
  }
}
</script>

<template>
  <EntityForm
    :title="editingId ? t('income.form.editTitle') : t('income.form.createTitle')"
    :submit-label="editingId ? t('income.form.save') : t('income.form.create')"
    :busy="busy"
    :error="failure"
    :state="state"
    :retrying="retrying"
    :problem="t('readState.incomeSource')"
    :missing="t('income.source.notFound')"
    data-testid="source-form"
    @submit="submit"
    @retry="retry"
  >
    <FormSection>
      <InputRow
        v-model="form.name"
        :label="t('income.form.name')"
        required
        :error="errors.name"
        maxlength="80"
        data-testid="source-name"
      />
      <FieldPair>
        <MoneyRow
          v-model="form.grossAmount"
          :label="t('income.form.gross')"
          :optional="t('form.optional')"
          :currency="form.currency"
          :scale="scale"
          :locale="amountLocale"
          :invalid-text="t('money.checkAmount', { scale })"
          :error="errors.gross"
          data-testid="source-gross"
          @invalid-change="invalid.gross = $event"
        />
        <AppCurrencySelect
          variant="pair"
          :model-value="form.currency"
          :label="t('income.form.currency')"
          :error="errors.currency"
          data-testid="source-currency"
          @update:model-value="pickCurrency"
        />
      </FieldPair>
      <PercentRow
        v-model="form.taxRate"
        :label="t('income.form.tax')"
        :locale="amountLocale"
        :invalid-text="t('errors.rateOutOfRange')"
        :error="errors.tax"
        data-testid="source-tax"
        @invalid-change="invalid.tax = $event"
      />
      <PercentRow
        v-model="form.commissionRate"
        :label="t('income.form.commission')"
        :locale="amountLocale"
        :invalid-text="t('errors.rateOutOfRange')"
        :error="errors.commission"
        data-testid="source-commission"
        @invalid-change="invalid.commission = $event"
      />
      <p
        v-if="!amountsHidden()"
        class="flex flex-wrap items-baseline justify-between gap-x-3 px-3 py-1"
        aria-live="polite"
      >
        <span class="text-muted-foreground text-sm">{{ t('income.form.net') }}</span>
        <span class="font-mono text-base tabular-nums" data-testid="source-net">{{ netText }}</span>
      </p>
      <SelectRow
        v-model="form.defaultAccountId"
        :label="t('income.form.defaultAccount')"
        :optional="t('form.optional')"
        :options="accountOptions"
        data-testid="source-account"
      />
      <InputRow
        v-model="form.activeFrom"
        :label="t('income.form.activeFrom')"
        required
        type="date"
        :error="errors.activeFrom"
        data-testid="source-active-from"
      />
      <InputRow
        v-model="form.activeTo"
        :label="t('income.form.activeTo')"
        :optional="t('form.optional')"
        type="date"
        :min="form.activeFrom"
        :error="errors.activeTo"
        data-testid="source-active-to"
      />
      <SwitchRow
        v-model="form.isPrimary"
        :label="t('income.form.primary')"
        :hint="t('income.form.primaryHint')"
        data-testid="source-primary"
      />
    </FormSection>

    <FormSection :title="t('income.form.payDays')">
      <DayOfMonthPicker
        :model-value="form.payDays"
        :aria-label="t('income.form.payDays')"
        @update:model-value="(v) => (form.payDays = Array.isArray(v) ? v : [])"
      />
      <p class="text-muted-foreground text-xs">
        {{ t('income.form.payDaysHint') }}
      </p>
    </FormSection>
  </EntityForm>
</template>
