<script setup lang="ts">
/**
 * An Income source, new or being changed. Gross is monthly; tax and commission
 * are typed as percentages and travel as fractions; the net between them is the
 * domain's own `netMonthly`, so the preview and the dashboard cannot disagree.
 *
 * A saved source goes to its own screen.
 */
import { computed, shallowRef, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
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
  useToast,
  type AmountLocale,
} from '@magermoney/ui';
import { useAccounts } from '@/modules/accounts';
import { AppCurrencySelect, useCurrencies, useCurrencyRegistry } from '@/modules/currencies';
import { useNewRecordCurrency } from '@/modules/rates';
import { errorKeyFor } from '@/shared/api/error-messages';
import {
  EntityForm,
  FormSection,
  periodRefused,
  useDraft,
  useEdited,
  useFormCheck,
  type Say,
} from '@/shared/forms';
import { formatMoney, formatOwnMoney } from '@/shared/money/format';
import { INCOME_SOURCES_KEY, useIncomeSources } from '../application/use-income-sources';
import {
  useCreateIncomeSource,
  useUpdateIncomeSource,
} from '../application/use-income-source-mutations';
import { todayIso } from '@/shared/dates/today';

const { t, locale } = useI18n();
const { toast } = useToast();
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
const draft = useDraft(
  'source',
  {
    name: '',
    grossAmount: '',
    currency: '',
    taxRate: '0',
    commissionRate: '0',
    payDays: [] as number[],
    separate: false,
    isPrimary: false,
    activeFrom: todayIso() as string,
    activeTo: '',
    defaultAccountId: NO_ACCOUNT,
  },
  [
    ['grossAmount', 'currency'],
    ['separate', 'isPrimary', 'defaultAccountId'],
  ],
);
const { form, invalid } = draft;
draft.fillFrom(
  () => existing.value,
  (s) => ({
    name: s.name,
    grossAmount: s.grossAmount,
    currency: s.currency,
    taxRate: s.taxRate,
    commissionRate: s.commissionRate,
    payDays: s.payDays,
    separate: s.separate ?? false,
    isPrimary: s.isPrimary,
    activeFrom: s.activeFrom,
    activeTo: s.activeTo ?? '',
    defaultAccountId: s.defaultAccountId ?? NO_ACCOUNT,
  }),
);
useNewRecordCurrency({
  taken: () => editingId.value !== null || (form.currency !== '' && draft.touched('currency')),
  put: (code) => draft.put({ currency: code }),
});

const amountLocale = computed(() => locale.value as AmountLocale);
const scale = computed(() => currencies.value.find((c) => c.code === form.currency)?.scale ?? 2);
const busy = computed(() => creating.value || updating.value);
const accountOptions = computed(() => [
  { value: NO_ACCOUNT, label: t('income.form.noAccount') },
  ...accounts.value
    .filter((a) => a.archivedAt === null)
    .map((a) => ({ value: a.id, label: `${a.name} · ${a.currency}` })),
]);

const { errors, check } = useFormCheck({
  name: () => (form.name.trim() === '' ? t('income.form.nameRequired') : undefined),
  gross: () => (invalid.grossAmount ? t('money.checkAmount', { scale: scale.value }) : undefined),
  currency: () => (form.currency === '' ? t('form.currencyRequired') : undefined),
  tax: () => (invalid.taxRate ? t('errors.rateOutOfRange') : undefined),
  commission: () => (invalid.commissionRate ? t('errors.rateOutOfRange') : undefined),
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

/** Not worked out from what is not an amount; `netText` never asks for it while amounts are hidden. */
const net = computed(() => {
  if (form.grossAmount === '' || invalid.grossAmount || invalid.taxRate || invalid.commissionRate)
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
/* Hidden, an empty gross reads like any other: that there is none is an amount too. */
const netText = computed(() => {
  if (amountsHidden()) return formatMoney('0', form.currency, amountLocale.value);
  return net.value ? formatOwnMoney(net.value, amountLocale.value, { flow: 'in' }) : '—';
});

/** Why the server refused the last save. */
const failure = shallowRef<unknown>();
/** The usual account by its name. */
const says: Say = (field, of) => {
  if (field !== 'defaultAccountId') return undefined;
  if (of.defaultAccountId === null) return t('income.form.noAccount');
  return accounts.value.find((a) => a.id === of.defaultAccountId)?.name;
};
const screen = useTemplateRef('screen');
async function submit() {
  failure.value = undefined;
  if (!check()) return;
  const input = {
    name: form.name.trim(),
    grossAmount: form.grossAmount === '' ? '0' : form.grossAmount,
    currency: form.currency,
    taxRate: form.taxRate,
    commissionRate: form.commissionRate,
    payDays: form.payDays,
    separate: form.separate,
    isPrimary: !form.separate && form.isPrimary,
    activeFrom: form.activeFrom,
    activeTo: form.activeTo || null,
    defaultAccountId: form.separate ? null : form.defaultAccountId || null,
  };
  try {
    const id = editingId.value;
    const saved = id
      ? await draft.sendTouched(input, (touched, seen) => update(id, touched, seen))
      : await draft.send(() => create(input));
    // An older API can save the source but omit the flag. Never invite a second creation.
    if (saved && input.separate && !saved.separate) toast(t('income.form.notSeparate'));
    await draft.leave(`/plan/income/${saved?.id ?? id}`);
  } catch (e) {
    if (await periodRefused(e, draft, check)) void screen.value?.toInvalid();
    else failure.value = e;
  }
}
</script>

<template>
  <EntityForm
    ref="screen"
    :title="editingId ? t('income.form.editTitle') : t('income.form.createTitle')"
    :submit-label="editingId ? t('income.form.save') : t('income.form.create')"
    :pending-label="t(editingId ? 'pending.saving' : 'pending.creating')"
    :draft="draft"
    :busy="busy"
    :error="failure ? t(errorKeyFor(failure, 'income.form.saveFailed')) : undefined"
    :failure="failure"
    :says="says"
    :saved-at="(id) => `/plan/income/${id}/edit`"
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
          @invalid-change="invalid.grossAmount = $event"
        />
        <AppCurrencySelect
          variant="pair"
          :model-value="form.currency"
          :label="t('income.form.currency')"
          :error="errors.currency"
          data-testid="source-currency"
          @pick="form.currency = $event"
        />
      </FieldPair>
      <PercentRow
        v-model="form.taxRate"
        :label="t('income.form.tax')"
        :locale="amountLocale"
        :invalid-text="t('errors.rateOutOfRange')"
        :error="errors.tax"
        data-testid="source-tax"
        @invalid-change="invalid.taxRate = $event"
      />
      <PercentRow
        v-model="form.commissionRate"
        :label="t('income.form.commission')"
        :locale="amountLocale"
        :invalid-text="t('errors.rateOutOfRange')"
        :error="errors.commission"
        data-testid="source-commission"
        @invalid-change="invalid.commissionRate = $event"
      />
      <p class="flex flex-wrap items-baseline justify-between gap-x-3 px-3 py-1" aria-live="polite">
        <span class="text-muted-foreground text-sm">{{ t('income.form.net') }}</span>
        <span
          class="font-mono text-base tabular-nums"
          :class="!amountsHidden() && net && !net.isZero() && 'text-inflow'"
          data-testid="source-net"
          >{{ netText }}</span
        >
      </p>
      <SwitchRow
        v-model="form.separate"
        :label="t('income.form.separate')"
        :hint="t('income.form.separateHint')"
        data-testid="source-separate"
      />
      <SelectRow
        v-if="!form.separate"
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
        :empty-text="t('form.dateEmpty')"
        :invalid-text="t('form.dateUnfinished')"
        :error="errors.activeFrom"
        data-testid="source-active-from"
        @invalid-change="invalid.activeFrom = $event"
      />
      <InputRow
        v-model="form.activeTo"
        :label="t('income.form.activeTo')"
        :optional="t('form.optional')"
        type="date"
        :empty-text="t('form.dateEmpty')"
        :clear-label="t('form.dateClear')"
        :min="form.activeFrom"
        :invalid-text="t('form.dateUnfinished')"
        :error="errors.activeTo"
        data-testid="source-active-to"
        @invalid-change="invalid.activeTo = $event"
      />
      <SwitchRow
        v-if="!form.separate"
        v-model="form.isPrimary"
        :label="t('income.form.primary')"
        :hint="t('income.form.primaryHint')"
        data-testid="source-primary"
      />
    </FormSection>

    <FormSection v-if="!form.separate" :title="t('income.form.payDays')">
      <DayOfMonthPicker
        :model-value="form.payDays"
        :aria-label="t('income.form.payDays')"
        @update:model-value="(v) => (form.payDays = Array.isArray(v) ? v : [])"
      />
      <p class="text-muted-foreground text-xs">
        {{ t('income.form.payDaysHint') }}
        <template v-if="existing?.paidThrough">
          {{ t('income.scheduleReset') }}
        </template>
      </p>
    </FormSection>
  </EntityForm>
</template>
