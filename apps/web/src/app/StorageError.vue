<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { RouteError } from '@magermoney/ui';
import { useTheme } from './theme';

useTheme();
const { t } = useI18n();
// A fresh window context also drops any partially hydrated in-memory cache.
const retry = () => window.location.reload();
</script>

<template>
  <main class="mx-auto max-w-sm px-4 py-10">
    <RouteError
      :title="t('storageUnavailable')"
      :action-label="t('readState.retry')"
      @retry="retry"
    />
  </main>
</template>
