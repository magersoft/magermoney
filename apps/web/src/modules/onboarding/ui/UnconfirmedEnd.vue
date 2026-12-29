<script setup lang="ts">
/** The end was not confirmed. Nothing here says it is over; the way home is open all the same. */
import { useI18n } from 'vue-i18n';
import { Button } from '@magermoney/ui';
import { useFirstRun } from '../application/first-run';

const emit = defineEmits<{ retry: [] }>();
const { t } = useI18n();
const run = useFirstRun();
</script>

<template>
  <div
    role="alert"
    class="flex flex-col gap-3 rounded-xl bg-surface p-4 shadow-card"
    data-testid="first-run-unconfirmed"
  >
    <div class="flex flex-col gap-1">
      <p class="text-base font-medium">
        {{ t('firstRun.unconfirmed.title') }}
      </p>
      <p class="text-sm text-muted-foreground">
        {{ t('firstRun.unconfirmed.body') }}
      </p>
    </div>
    <div class="flex flex-wrap gap-2">
      <Button
        type="button"
        class="h-auto min-h-11 px-4 whitespace-normal"
        :pending="run.finishing.value"
        :pending-label="t('pending.finishing')"
        reserve
        data-testid="first-run-retry"
        @click="emit('retry')"
      >
        {{ t('firstRun.unconfirmed.retry') }}
      </Button>
      <Button
        type="button"
        variant="outline"
        class="h-auto min-h-11 px-4 whitespace-normal"
        data-testid="first-run-home"
        @click="run.leave"
      >
        {{ t('firstRun.unconfirmed.home') }}
      </Button>
    </div>
  </div>
</template>
