<script setup lang="ts">
/**
 * Writing an owned thing down, and changing one.
 *
 * What it is worth is not a field here: worth is an opinion with a date, so it
 * is recorded on the asset's own screen as a valuation (ADR 0002). What is
 * asked here is what the thing is, what currency it is thought of in, whether
 * it counts towards the capital, and — if it is known — what it cost.
 */
import { computed, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import {
  FieldPair,
  InputRow,
  MoneyRow,
  SwitchRow,
  useToast,
  type AmountLocale,
} from '@magermoney/ui';
import { AppCurrencySelect, useCurrencies } from '@/modules/currencies';
import { useDisplayCurrency } from '@/modules/rates';
import type { MarkColor } from '@magermoney/domain';
import { errorKeyFor } from '@/shared/api/error-messages';
import MarkField from '@/shared/marks/MarkField.vue';
import { EntityForm, FormSection, useEdited, useFormCheck } from '@/shared/forms';
import { useCreateAsset, useUpdateAsset } from '../application/use-asset-mutations';
import { ASSETS_KEY, useAssets } from '../application/use-assets';

const router = useRouter();
const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);
const { toast } = useToast();
const { current } = useDisplayCurrency();
const { dtos } = useAssets();
const { create, isPending: creating } = useCreateAsset();
const { update, isPending: updating } = useUpdateAsset();

const {
  id: editingId,
  record: existing,
  state,
  retry,
  retrying,
} = useEdited(ASSETS_KEY, (id) => dtos.value.find((a) => a.id === id));

const form = reactive({
  name: '',
  icon: null as string | null,
  color: null as MarkColor | null,
  currency: current.value,
  countsInTotal: false,
  acquiredOn: '',
  purchasePrice: '',
});
const currencies = useCurrencies();
const scale = computed(() => currencies.value.find((c) => c.code === form.currency)?.scale ?? 2);
const draftInvalid = ref(false);

watch(
  existing,
  (a) => {
    if (!a) return;
    form.name = a.name;
    form.icon = a.icon;
    form.color = a.color;
    form.currency = a.currency;
    form.countsInTotal = a.countsInTotal;
    form.acquiredOn = a.acquiredOn ?? '';
    form.purchasePrice = a.purchasePrice ?? '';
  },
  { immediate: true },
);

const isPending = computed(() => creating.value || updating.value);
const { errors, check } = useFormCheck({
  name: () => (form.name.trim() === '' ? t('assets.form.nameRequired') : undefined),
  price: () => (draftInvalid.value ? t('money.checkAmount', { scale: scale.value }) : undefined),
});

/** Why the server refused the last save. */
const failure = ref('');
async function submit() {
  failure.value = '';
  if (!check()) return;
  const purchasePrice = form.purchasePrice || null;
  const input = {
    name: form.name.trim(),
    icon: form.icon,
    color: form.color,
    currency: form.currency,
    countsInTotal: form.countsInTotal,
    acquiredOn: form.acquiredOn === '' ? null : form.acquiredOn,
  };
  try {
    const saved = editingId.value
      ? await update(editingId.value, {
          ...input,
          ...(purchasePrice === existing.value?.purchasePrice ? {} : { purchasePrice }),
        })
      : await create({ ...input, purchasePrice });
    toast.success(editingId.value ? t('assets.form.saved') : t('assets.form.created'));
    await router.replace({ name: 'asset', params: { id: saved.id } });
  } catch (e) {
    failure.value = t(errorKeyFor(e, 'assets.form.saveFailed'));
  }
}
</script>

<template>
  <EntityForm
    :title="editingId ? t('assets.form.editTitle') : t('assets.form.newTitle')"
    :submit-label="editingId ? t('assets.form.save') : t('assets.form.create')"
    :busy="isPending"
    :error="failure"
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
        <MarkField
          v-model:emoji="form.icon"
          v-model:color="form.color"
          :name="form.name"
          class="mt-1.5"
        />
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
          @invalid-change="draftInvalid = $event"
        />
        <AppCurrencySelect
          v-model="form.currency"
          variant="pair"
          :label="t('assets.form.currency')"
          data-testid="asset-currency"
        />
      </FieldPair>
      <InputRow
        v-model="form.acquiredOn"
        :label="t('assets.form.acquired')"
        :optional="t('form.optional')"
        type="date"
        data-testid="asset-acquired"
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
