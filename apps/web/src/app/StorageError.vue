<script setup lang="ts">
import { onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import ReloadButton from '@/shared/layout/ReloadButton.vue';
import { revealApp } from '@/shared/layout/start-wait';
import { useTheme } from './theme';

useTheme();
const { t } = useI18n();
onMounted(revealApp);
</script>

<template>
  <main class="mx-auto max-w-sm px-4 py-10">
    <div role="alert" class="space-y-3">
      <h1 class="text-xl font-semibold">
        {{ t('storageUnavailable.title') }}
      </h1>
      <p>{{ t('storageUnavailable.status') }}</p>
      <p>{{ t('storageUnavailable.help') }}</p>
    </div>
    <!-- A fresh window context also drops any partially hydrated in-memory cache. -->
    <ReloadButton class="mt-5 min-h-11">
      {{ t('readState.retry') }}
    </ReloadButton>
  </main>
</template>
