<script setup lang="ts">
/**
 * One expense in a list. The amount is what will be charged, in the currency it
 * is charged in; a yearly one says under it what it costs a month, which is
 * the share the month's total counts.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';
import type { Expense, Money } from '@magermoney/domain';
import { TransactionRow, type AmountLocale } from '@magermoney/ui';
import { formatOwnMoney } from '@/shared/money/format';

const {
  expense,
  monthly = undefined,
  about = [],
  display,
} = defineProps<{
  expense: Expense;
  /** What it costs a month, for a yearly one. */
  monthly?: Money;
  /** What to say of it under the name, in order. */
  about?: readonly (string | undefined)[];
  /** The currency the screen counts in: only another one needs its code. */
  display: string;
}>();

const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);
const code = computed(() => expense.amount.currency.code);
</script>

<template>
  <TransactionRow
    :as="RouterLink"
    :href="`/plan/expenses/${expense.id}/edit`"
    :title="expense.name"
    :category="about.filter(Boolean).join(' · ') || undefined"
    :amount="expense.amount.toString()"
    variant="out"
    :code="code"
    :scale="expense.amount.currency.scale"
    :locale="amountLocale"
    :show-code="code !== display"
    :time="
      monthly && expense.period === 'yearly'
        ? t('expenses.perMonth', { amount: formatOwnMoney(monthly, amountLocale) })
        : undefined
    "
    :data-testid="`expense-row-${expense.id}`"
  />
</template>
