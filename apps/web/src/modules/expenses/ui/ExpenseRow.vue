<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';
import type { Expense, Money } from '@magermoney/domain';
import { TransactionRow, type AmountLocale } from '@magermoney/ui';

const {
  expense,
  monthly,
  about = [],
  display,
  selecting = false,
  checked = false,
} = defineProps<{
  expense: Expense;
  monthly: Money;
  about?: readonly (string | undefined)[];
  display: string;
  selecting?: boolean;
  checked?: boolean;
}>();
const emit = defineEmits<{ toggle: [] }>();
const { t, locale } = useI18n();
</script>
<template>
  <TransactionRow
    :as="selecting ? 'label' : RouterLink"
    :href="selecting ? undefined : `/plan/expenses/${expense.id}/edit`"
    :title="expense.name"
    wrap-title
    full-width-category
    :category="about.filter(Boolean).join(' · ') || undefined"
    :amount="monthly.toString()"
    variant="out"
    :code="monthly.currency.code"
    :scale="monthly.currency.scale"
    :locale="locale as AmountLocale"
    :show-code="monthly.currency.code !== display"
    :data-testid="`expense-row-${expense.id}`"
    class="min-h-12"
    :class="selecting && checked ? 'bg-surface-sunken' : ''"
  >
    <template v-if="selecting" #leading>
      <input type="checkbox" class="size-5 shrink-0" :checked="checked" @change="emit('toggle')" />
    </template>
    <template v-if="expense.period === 'yearly'" #badge>
      <span class="ms-1 inline-block rounded bg-surface-sunken px-1.5 py-0.5 text-xs font-medium">{{
        t('expenses.annual')
      }}</span>
    </template>
    <template v-if="expense.period === 'yearly'" #secondary>
      <span class="text-xs text-muted-foreground">{{ t('expenses.perMonth') }}</span>
    </template>
  </TransactionRow>
</template>
