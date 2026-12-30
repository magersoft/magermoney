<script setup lang="ts">
/**
 * Writing an owned thing down, and changing one.
 *
 * What it is worth is not a field here: worth is an opinion with a date, so it
 * is recorded on the asset's own screen as a valuation (ADR 0002). What is
 * asked here is what the thing is, what currency it is thought of in, whether
 * it counts towards the capital, and — if it is known — what it cost.
 */
import { computed, shallowRef } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  FieldPair,
  InputRow,
  MoneyRow,
  SwitchRow,
  useToast,
  type AmountLocale,
} from '@magermoney/ui';
import { AppCurrencySelect, useCurrencies } from '@/modules/currencies';
import { useNewRecordCurrency } from '@/modules/rates';
import type { MarkColor } from '@magermoney/domain';
import { errorKeyFor } from '@/shared/api/error-messages';
import { isTold } from '@/shared/api/late-answers';
import MarkField from '@/shared/marks/MarkField.vue';
import { EntityForm, FormSection, useDraft, useEdited, useFormCheck } from '@/shared/forms';
import { useCreateAsset, useUpdateAsset } from '../application/use-asset-mutations';
import { ASSETS_KEY, useAssets } from '../application/use-assets';

const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);
const { toast } = useToast();
const { dtos } = useAssets();
const { create, isPending: creating } = useCreateAsset();
const { update, isPending: updating } = useUpdateAsset();

const {
  id: editingId,
  record: existing,
  state,
  retry,
  retrying,
} = useEdited(ASSETS_KEY, (id) => dtos.value.find((a) => a.id === id && a.archivedAt === null));

const draft = useDraft(
  'asset',
  {
    name: '',
    icon: null as string | null,
    color: null as MarkColor | null,
    currency: '',
    countsInTotal: false,
    acquiredOn: '',
    purchasePrice: '',
  },
  [['purchasePrice', 'currency']],
);
const { form, invalid } = draft;
draft.fillFrom(
  () => existing.value,
  (a) => ({
    name: a.name,
    icon: a.icon,
    color: a.color,
    currency: a.currency,
    countsInTotal: a.countsInTotal,
    acquiredOn: a.acquiredOn ?? '',
    purchasePrice: a.purchasePrice ?? '',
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
  name: () => (form.name.trim() === '' ? t('assets.form.nameRequired') : undefined),
  price: () => (invalid.purchasePrice ? t('money.checkAmount', { scale: scale.value }) : undefined),
  /* Only before the currency list has arrived: there is nothing to send yet. */
  currency: () => (form.currency === '' ? t('form.currencyRequired') : undefined),
  date: () => (invalid.acquiredOn ? t('form.dateUnfinished') : undefined),
});

/** Why the server refused the last save. */
const failure = shallowRef<unknown>();
async function submit() {
  failure.value = undefined;
  if (!check()) return;
  const input = {
    name: form.name.trim(),
    icon: form.icon,
    color: form.color,
    currency: form.currency,
    countsInTotal: form.countsInTotal,
    acquiredOn: form.acquiredOn === '' ? null : form.acquiredOn,
    purchasePrice: form.purchasePrice || null,
  };
  try {
    const id = editingId.value;
    const saved = id
      ? await draft.sendTouched(input, (touched, seen) => update(id, touched, seen))
      : await draft.send(() => create(input));
    /* Nothing touched, nothing written: nothing to say. */
    if (saved && !draft.left() && !isTold(saved))
      toast.success(id ? t('assets.form.saved') : t('assets.form.created'));
    await draft.leave({ name: 'asset', params: { id: saved?.id ?? id } });
  } catch (e) {
    failure.value = e;
  }
}
</script>

<template>
  <EntityForm
    :title="editingId ? t('assets.form.editTitle') : t('assets.form.newTitle')"
    :submit-label="editingId ? t('assets.form.save') : t('assets.form.create')"
    :pending-label="t(editingId ? 'pending.saving' : 'pending.creating')"
    :draft="draft"
    tells-saved
    :busy="isPending"
    :error="failure ? t(errorKeyFor(failure, 'assets.form.saveFailed')) : undefined"
    :failure="failure"
    :saved-at="(id) => `/assets/${id}/edit`"
    :state="state"
    :retrying="retrying"
    :problem="t('assets.error.title')"
    :missing="t('assets.form.missing')"
    data-testid="asset-form"
    @submit="submit"
    @retry="retry"
  >
    <FormSection>
      <!-- The disc beside the name it is drawn from: its initial is the name's first letter. -->
      <div class="flex flex-wrap items-start gap-3">
        <MarkField v-model:emoji="form.icon" v-model:color="form.color" :name="form.name" />
        <InputRow
          v-model="form.name"
          :label="t('assets.form.name')"
          required
          maxlength="60"
          :placeholder="t('assets.form.namePlaceholder')"
          :error="errors.name"
          class="min-w-0 flex-[1_1_10rem]"
          data-testid="asset-name"
        />
      </div>
      <FieldPair>
        <MoneyRow
          v-model="form.purchasePrice"
          :label="t('assets.form.price')"
          :optional="t('form.optional')"
          :currency="form.currency"
          :scale="scale"
          :locale="amountLocale"
          :invalid-text="t('money.checkAmount', { scale })"
          :error="errors.price"
          data-testid="asset-price"
          @invalid-change="invalid.purchasePrice = $event"
        />
        <AppCurrencySelect
          variant="pair"
          :model-value="form.currency"
          :label="t('assets.form.currency')"
          :error="errors.currency"
          data-testid="asset-currency"
          @pick="form.currency = $event"
        />
      </FieldPair>
      <InputRow
        v-model="form.acquiredOn"
        :label="t('assets.form.acquired')"
        :optional="t('form.optional')"
        type="date"
        :empty-text="t('form.dateEmpty')"
        :clear-label="t('form.dateClear')"
        :invalid-text="t('form.dateUnfinished')"
        :error="errors.date"
        data-testid="asset-acquired"
        @invalid-change="invalid.acquiredOn = $event"
      />
      <SwitchRow
        v-model="form.countsInTotal"
        :label="t('assets.form.counts')"
        :hint="t('assets.form.countsHint')"
        data-testid="asset-counts"
      />
    </FormSection>
  </EntityForm>
</template>
