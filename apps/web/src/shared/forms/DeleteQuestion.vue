<script setup lang="ts" generic="T extends object">
/**
 * «Delete it?», with what goes: the amount, the account, the date. The same question is
 * asked again when somebody has changed the record before the answer came: nothing was
 * deleted, and it shows the record as it is now, with what it was beside it (ADR 0031).
 *
 * It opens only with amounts shown (`useDeleteQuestion`), and masks them like any other
 * if they are hidden while it stands; the answer then asks to show them first.
 *
 * What it looks like is fetched as soon as there is something to delete. If that has not
 * come by the time it is asked for, the person is told that nothing was deleted, and the
 * next press asks for it again. So a sheet that can also be open over nothing has this
 * under a `v-if`.
 */
import { computed, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useToast } from '@magermoney/ui';
import { useAskedFrom } from '@/shared/layout/asked-from';
import { retryingImport, useLazyComponent } from '@/shared/layout/lazy-component';
import type { DeleteQuestion, DeleteWords } from './use-delete-question';

const props = defineProps<{ question: DeleteQuestion<T> } & DeleteWords>();
const emit = defineEmits<{ confirm: [record: T] }>();

const { t } = useI18n();
const { toast } = useToast();
const {
  component: dialog,
  state,
  load,
} = useLazyComponent(retryingImport(() => import('./delete-dialog'), 'DeleteDialog'));
load();

const { remember, goBack } = useAskedFrom();
const open = computed(() => props.question.open.value);
watch(
  open,
  (now) => {
    if (!now) return;
    remember();
    load();
  },
  { flush: 'sync' },
);
watch([open, state], ([open, state]) => {
  if (!open || (state !== 'failed' && state !== 'late')) return;
  const words = props.question.changed.value ? 'errors.deleteChanged' : 'errors.deleteUnasked';
  props.question.close();
  toast(() => t(words));
});
function closed(event: Event) {
  event.preventDefault();
  /* The answer may come before it is gone, and the screen has put the focus where to go on. */
  const at = document.activeElement;
  if (at === null || at === document.body || at.closest('[role="alertdialog"]')) goBack();
}
</script>

<template>
  <dialog.DeleteDialog
    v-if="dialog"
    v-bind="props"
    @confirm="emit('confirm', $event as T)"
    @closed="closed"
  />
</template>
