<script setup lang="ts">
/** What comes in, by source: what is left of it in a month, and on which days it is paid. */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { netMonthly } from '@magermoney/domain';
import { INCOME_SOURCES_KEY, payDaysLabel, useIncomeSources } from '@/modules/income';
import EntriesStep, { type Entry } from './EntriesStep.vue';

const { t } = useI18n();
const { sources } = useIncomeSources();
const entries = computed<Entry[]>(() =>
  sources.value.map((source) => {
    const days = payDaysLabel(source.payDays);
    return {
      id: source.id,
      name: source.name,
      about: source.separate
        ? t('income.separate')
        : days
          ? t('income.payDays', { days })
          : t('income.irregular'),
      amount: netMonthly(source),
    };
  }),
);
</script>

<template>
  <EntriesStep step="income" :entries="entries" :query-key="INCOME_SOURCES_KEY" />
</template>
