<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { RouteError } from '@magermoney/ui';
import type { ScreenState } from '@/shared/query/screen-state';

defineProps<{ state: ScreenState; title: string; pending: boolean; actionLabel?: string }>();
const emit = defineEmits<{ retry: [] }>();
const { t } = useI18n();
</script>

<template>
  <RouteError
    :title="
      state === 'offline'
        ? t('readState.offline')
        : state === 'missing'
          ? t('readState.missing')
          : title
    "
    :action-label="actionLabel ?? t('readState.retry')"
    :pending-label="t('readState.retrying')"
    :pending="pending"
    @retry="emit('retry')"
  />
</template>
