<script setup lang="ts">
/**
 * The record was changed on another device, or in another tab, after the person
 * opened it, and in the very field they have just changed. The server wrote
 * nothing (ADR 0031): writing theirs over a value they have not seen is a thing
 * to ask about. So both are shown, and either answer ends in a save: «mine»
 * sends it again over what is shown here, «theirs» lets go of these fields and
 * sends the rest. The third goes back to the form, with everything typed in it.
 *
 * It takes any failure and asks about this one alone, like `SavedBefore`, and
 * stands in the same places. What the screen does with an answer is its own: a
 * form does it by its draft (`EntityForm`), a sheet by `settle`.
 *
 * The question is fetched when it is first needed. If it does not come, the person
 * is told in a line that nothing was saved, and the next press asks for it again.
 */
import { computed, ref, shallowRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { revealFirst, useToast } from '@magermoney/ui';
import { RecordChangedError } from '@/shared/api/edits';
import { useAskedFrom } from '@/shared/layout/asked-from';
import { retryingImport, useLazyComponent } from '@/shared/layout/lazy-component';
import type { Say } from './changed-fields';

const props = defineProps<{ failure: unknown; say?: Say | undefined }>();
const emit = defineEmits<{
  mine: [changed: RecordChangedError];
  theirs: [changed: RecordChangedError];
}>();

const { t } = useI18n();
const { toast } = useToast();
const { remember, goBack } = useAskedFrom();
const changed = computed(() =>
  props.failure instanceof RecordChangedError ? props.failure : undefined,
);
const {
  component: question,
  state,
  load,
} = useLazyComponent(retryingImport(() => import('./changed-question'), 'ChangedQuestion'));
const asking = ref(false);
/** What the question is about, until it has closed: the failure may be gone before that. */
const about = shallowRef<RecordChangedError>();
watch(
  changed,
  (failure) => {
    asking.value = false;
    if (!failure) return;
    about.value = failure;
    remember();
    asking.value = true;
    load();
  },
  { immediate: true },
);
watch(state, (state) => {
  if (asking.value && (state === 'failed' || state === 'late'))
    toast(() => t('errors.recordChanged'));
});

/* Sent once the question is gone, from the button the person comes back to: see `SavedBefore`. */
let next: (() => void) | undefined;
function answer(which: 'mine' | 'theirs') {
  const failure = changed.value;
  if (!failure || !revealFirst()) return;
  asking.value = false;
  next = () => (which === 'mine' ? emit('mine', failure) : emit('theirs', failure));
}
function closed(event: Event) {
  event.preventDefault();
  goBack();
  next?.();
  next = undefined;
}
</script>

<template>
  <question.ChangedQuestion
    v-if="question && about"
    v-model:open="asking"
    :changed="about"
    :say="props.say"
    @answer="answer"
    @closed="closed"
  />
</template>
