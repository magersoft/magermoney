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
 */
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  revealFirst,
} from '@magermoney/ui';
import { RecordChangedError } from '@/shared/api/edits';
import { useAskedFrom } from '@/shared/layout/asked-from';
import ChangedRows from './ChangedRows.vue';
import type { Say } from './changed-fields';

const props = defineProps<{ failure: unknown; say?: Say | undefined }>();
const emit = defineEmits<{
  mine: [changed: RecordChangedError];
  theirs: [changed: RecordChangedError];
}>();

const { t } = useI18n();
const { remember, goBack } = useAskedFrom();
const changed = computed(() =>
  props.failure instanceof RecordChangedError ? props.failure : undefined,
);
/** Something of the edit has nothing to do with the question, and is saved by either answer. */
const rest = computed(
  () =>
    changed.value !== undefined &&
    Object.keys(changed.value.mine).some((field) => !changed.value!.fields.includes(field)),
);
const asking = ref(false);
watch(
  changed,
  (failure) => {
    asking.value = false;
    if (!failure) return;
    remember();
    asking.value = true;
  },
  { immediate: true },
);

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
  <AlertDialog :open="asking" @update:open="asking = $event">
    <AlertDialogContent data-testid="changed-elsewhere" @close-auto-focus="closed">
      <AlertDialogHeader>
        <AlertDialogTitle>{{ t('form.changed.title') }}</AlertDialogTitle>
        <!-- The values are read out with the question: they are what it is about. -->
        <AlertDialogDescription as="div" class="flex w-full flex-col gap-3">
          <p>
            {{ t('form.changed.body') }}
            <template v-if="rest">
              {{ t('form.changed.rest') }}
            </template>
          </p>
          <ChangedRows v-if="changed" :changed="changed" :say="props.say" />
        </AlertDialogDescription>
      </AlertDialogHeader>
      <!-- Three answers in words do not fit in a row. -->
      <AlertDialogFooter class="sm:flex-col-reverse">
        <AlertDialogCancel class="min-h-11" data-testid="changed-back">
          {{ t('form.changed.back') }}
        </AlertDialogCancel>
        <AlertDialogAction
          variant="outline"
          class="min-h-11"
          data-testid="changed-keep-theirs"
          @click.prevent="answer('theirs')"
        >
          {{ t('form.changed.keepTheirs') }}
        </AlertDialogAction>
        <AlertDialogAction
          class="min-h-11"
          data-testid="changed-save-mine"
          @click.prevent="answer('mine')"
        >
          {{ t('form.changed.saveMine') }}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
