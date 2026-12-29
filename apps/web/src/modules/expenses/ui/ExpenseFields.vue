<script setup lang="ts">
/** What a regular expense is, besides its name and how much: the same rows on the screen and in the sheet. */
import { computed, useId } from 'vue';
import { useI18n } from 'vue-i18n';
import { EXPENSE_PERIODS } from '@magermoney/domain';
import { InputRow, SelectRow } from '@magermoney/ui';
import { useCategoryChoices } from './category-choices';
import { NO_MONTH, type ExpenseForm } from './use-expense-form';

const props = defineProps<{ expense: ExpenseForm }>();
const { form, invalid, errors, categories, categoryKept, amountLocale } = props.expense;

const { t } = useI18n();
const listId = useId();
const { options, suggestions } = useCategoryChoices(() => categories.value);
const shortcuts = computed(() => suggestions.value.filter((s) => s.key !== 'other'));
const periodOptions = computed(() =>
  EXPENSE_PERIODS.map((p) => ({ value: p, label: t(`expenses.period.${p}`) })),
);
const monthOptions = computed(() => [
  { value: NO_MONTH, label: t('expenses.form.noMonth') },
  ...Array.from({ length: 12 }, (_, i) => ({
    value: String(i + 1),
    label: new Intl.DateTimeFormat(amountLocale.value === 'ru' ? 'ru-RU' : 'en-US', {
      month: 'long',
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(2026, i, 1))),
  })),
]);
</script>

<template>
  <InputRow
    v-model="form.category"
    :label="t('expenses.form.category')"
    required
    :placeholder="t(categoryKept ? 'expenses.form.categoryKept' : 'expenses.form.categoryHint')"
    :error="errors.category"
    :list="listId"
    maxlength="60"
    data-testid="expense-category"
  />
  <datalist :id="listId">
    <option v-for="c in options" :key="c.value" :value="c.label" />
  </datalist>
  <div v-if="shortcuts.length" class="flex flex-wrap gap-x-4 px-3">
    <button
      v-for="s in shortcuts"
      :key="s.key"
      type="button"
      class="min-h-11 rounded-lg text-sm text-accent-foreground focus-visible:outline-2 focus-visible:outline-ring"
      @click="form.category = s.name"
    >
      {{ s.name }}
    </button>
  </div>

  <SelectRow
    v-model="form.period"
    :label="t('expenses.form.period')"
    :options="periodOptions"
    data-testid="expense-period"
  />
  <SelectRow
    v-if="form.period === 'yearly'"
    v-model="form.billingMonth"
    :label="t('expenses.form.billingMonth')"
    :options="monthOptions"
    data-testid="expense-billing-month"
  />

  <InputRow
    v-model="form.activeFrom"
    :label="t('expenses.form.activeFrom')"
    required
    type="date"
    :empty-text="t('form.dateEmpty')"
    :invalid-text="t('form.dateUnfinished')"
    :error="errors.activeFrom"
    data-testid="expense-active-from"
    @invalid-change="invalid.activeFrom = $event"
  />
  <InputRow
    v-model="form.activeTo"
    :label="t('expenses.form.activeTo')"
    :optional="t('form.optional')"
    type="date"
    :empty-text="t('form.dateEmpty')"
    :clear-label="t('form.dateClear')"
    :min="form.activeFrom"
    :invalid-text="t('form.dateUnfinished')"
    :error="errors.activeTo"
    data-testid="expense-active-to"
    @invalid-change="invalid.activeTo = $event"
  />
</template>
