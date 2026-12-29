<script setup lang="ts">
/**
 * The last word before "Forgot PIN" leaves for sign-in: what it costs and which
 * account to choose. It counts nothing: the closed screen does not say whether
 * there is anything behind it (ADR 0024), and sign-in names the number anyway.
 */
import { ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  PendingRing,
} from '@magermoney/ui';
import { usePinReset, type PinResetError } from '@/modules/auth';
import { usePrivacy } from '@/shared/privacy';

const open = defineModel<boolean>('open', { required: true });
const { t } = useI18n();
const reset = usePinReset();
const privacy = usePrivacy();
const starting = ref(false);
const problem = ref<PinResetError | 'leaving' | null>(null);
let turn = 0;

async function start() {
  const mine = ++turn;
  problem.value = null;
  starting.value = true;
  const answer = await reset.start();
  // With no error the app is on its way to sign-in, and this screen goes with it.
  if (mine !== turn || answer.isOk()) return;
  starting.value = false;
  problem.value = answer.error;
}

async function stay() {
  if (starting.value) {
    turn++;
    starting.value = false;
    const answer = await reset.cancel();
    if (answer.isErr() && answer.error === 'leaving') return void (problem.value = 'leaving');
  }
  open.value = false;
}

watch(open, (now) => {
  if (now) problem.value = null;
});
// Opened by another way while this waited: nobody is to be signed out from under it.
watch(privacy.locked, (locked) => void (!locked && starting.value && stay()), { flush: 'sync' });
</script>

<template>
  <AlertDialog :open="open" @update:open="(now: boolean) => !now && stay()">
    <AlertDialogContent aria-modal="true">
      <AlertDialogHeader>
        <AlertDialogTitle class="text-start">
          {{ t('pinReset.title') }}
        </AlertDialogTitle>
        <AlertDialogDescription as="div" class="space-y-2 text-start text-pretty">
          <p>{{ t('pinReset.body') }}</p>
          <p>{{ t('pinReset.drafts') }}</p>
          <p>{{ t('pinReset.queue') }}</p>
        </AlertDialogDescription>
      </AlertDialogHeader>
      <p v-if="starting" role="status" class="flex items-center gap-2 text-sm">
        <PendingRing />
        {{ t('pinReset.starting') }}
      </p>
      <p v-else-if="problem" role="alert" class="text-destructive text-sm">
        {{ t(`pinReset.${problem}`) }}
      </p>
      <AlertDialogFooter>
        <!-- First in the page, so the question opens with the focus on the way back. -->
        <Button
          type="button"
          variant="outline"
          class="h-auto min-h-11 whitespace-normal"
          data-testid="reset-stay"
          @click="stay"
        >
          {{ t(starting ? 'pinReset.cancel' : 'pinReset.stay') }}
        </Button>
        <Button
          type="button"
          class="h-auto min-h-11 whitespace-normal"
          data-testid="reset-start"
          :pending="starting"
          inside
          @click="start"
        >
          {{ t('pinReset.confirm') }}
        </Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
