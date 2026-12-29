<script setup lang="ts">
import { inject, onUnmounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
} from '@magermoney/ui';
import { APP_UPDATE } from './app-update';

/** `inList`: a row of the list of what was not saved, and not a notice over the screen. */
const { inList = false } = defineProps<{ inList?: boolean }>();

const update = inject(APP_UPDATE, null);
const { t } = useI18n();
const open = ref(false);
const applying = ref(false);
const failed = ref(false);
onUnmounted(() => {
  open.value = false;
});

async function apply() {
  if (!update || applying.value) return;
  failed.value = false;
  applying.value = true;
  try {
    await update.apply(() => open.value);
  } catch {
    failed.value = true;
  } finally {
    applying.value = false;
  }
}
</script>

<template>
  <div
    v-if="update?.available.value"
    :data-notice="inList ? undefined : ''"
    class="flex flex-wrap items-center justify-between gap-x-2 rounded-xl py-1 ps-4 pe-2 text-sm"
    :class="inList ? 'bg-surface-sunken mx-4' : 'bg-surface shadow-card mb-4'"
  >
    <span role="status" class="py-2">{{ t('update.available') }}</span>
    <Button variant="link" class="min-h-11 shrink-0" aria-haspopup="dialog" @click="open = true">
      {{ t('update.action') }}
    </Button>
    <AlertDialog v-model:open="open">
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{{ t('update.title') }}</AlertDialogTitle>
          <AlertDialogDescription>
            {{ t('update.warning') }}
            <template v-if="inList">
              {{ t('update.listStays') }}
            </template>
          </AlertDialogDescription>
          <p v-if="update.sending.value" role="status" class="text-muted-foreground text-sm">
            {{ t('update.sending') }}
          </p>
          <p v-else-if="failed" role="alert" class="text-destructive text-sm">
            {{ t('update.failed') }}
          </p>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{{ t('update.later') }}</AlertDialogCancel>
          <Button
            :pending="applying || update.sending.value"
            :pending-label="t('pending.updating')"
            reserve
            @click="apply"
          >
            {{ t('update.action') }}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>
</template>
