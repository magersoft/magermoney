<script setup lang="ts">
/** The person's currencies as a screen of the settings. What can be done to them is `CurrencySettings`. */
import { useI18n } from 'vue-i18n';
import { usePageTitle } from '@/shared/layout/page-bar';
import CurrencySettings from './CurrencySettings.vue';

const { t } = useI18n();
usePageTitle(() => t('currencies.title'));
</script>

<template>
  <section class="pb-8">
    <!-- The bar carries this on a phone; a wide window's bar carries the links. -->
    <h1 class="sr-only text-2xl font-semibold tracking-[-0.01em] md:not-sr-only">
      {{ t('currencies.title') }}
    </h1>
    <p class="text-muted-foreground mt-1 text-xs">
      {{ t('currencies.hint') }}
    </p>
    <CurrencySettings />
  </section>
</template>
