<script setup lang="ts">
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { Button } from '@magermoney/ui';
import { useTheme } from './theme';

const props = defineProps<{ retryPrivacy?: () => Promise<void> }>();
const retrying = ref(false);
useTheme();
const { t } = useI18n();
// A fresh window context also drops any partially hydrated in-memory cache.
async function retry() {
  if (!props.retryPrivacy) return window.location.reload();
  if (retrying.value) return;
  retrying.value = true;
  try {
    await props.retryPrivacy();
  } finally {
    retrying.value = false;
  }
}
</script>

<template>
  <main class="mx-auto max-w-sm px-4 py-10">
    <div role="alert" class="space-y-3">
      <h1 class="text-xl font-semibold">
        {{ retryPrivacy ? t('privacyUnavailable.title') : t('storageUnavailable.title') }}
      </h1>
      <p>{{ retryPrivacy ? t('privacyUnavailable.status') : t('storageUnavailable.status') }}</p>
      <p>{{ t('storageUnavailable.help') }}</p>
    </div>
    <Button type="button" class="mt-5 min-h-11" :disabled="retrying" @click="retry">
      {{ t('readState.retry') }}
    </Button>
  </main>
</template>
