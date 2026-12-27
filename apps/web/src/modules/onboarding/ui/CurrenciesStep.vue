<script setup lang="ts">
/** The first question. Everything on it is saved as it is chosen, so the way on has nothing to wait for. */
import { useI18n } from 'vue-i18n';
import { CurrencySettings } from '@/modules/currencies';
import StepNext from './StepNext.vue';
import StepQuestion from './StepQuestion.vue';

const { t } = useI18n();
</script>

<template>
  <StepQuestion :title="t('firstRun.currencies.title')" :hint="t('firstRun.currencies.hint')">
    <CurrencySettings class="-mt-2" />
    <template #foot>
      <StepNext step="currencies" :label="t('firstRun.next')" />
    </template>
  </StepQuestion>
</template>
