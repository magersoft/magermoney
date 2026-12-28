<script setup lang="ts">
/**
 * The question itself, with both values. It is a file of its own, fetched when there
 * is something to ask (`ChangedElsewhere`), so that a start does not pay for it.
 */
import { computed } from 'vue';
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
} from '@magermoney/ui';
import type { RecordChangedError } from '@/shared/api/edits';
import ChangedRows from './ChangedRows.vue';
import type { Say } from './changed-fields';

const props = defineProps<{ open: boolean; changed: RecordChangedError; say?: Say | undefined }>();
const emit = defineEmits<{
  'update:open': [open: boolean];
  answer: [which: 'mine' | 'theirs'];
  closed: [event: Event];
}>();

const { t } = useI18n();
/** Something of the edit has nothing to do with the question, and is saved by either answer. */
const rest = computed(() =>
  Object.keys(props.changed.mine).some((field) => !props.changed.fields.includes(field)),
);
</script>

<template>
  <AlertDialog :open="props.open" @update:open="emit('update:open', $event)">
    <AlertDialogContent data-testid="changed-elsewhere" @close-auto-focus="emit('closed', $event)">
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
          <ChangedRows :changed="props.changed" :say="props.say" />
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
          @click.prevent="emit('answer', 'theirs')"
        >
          {{ t('form.changed.keepTheirs') }}
        </AlertDialogAction>
        <AlertDialogAction
          class="min-h-11"
          data-testid="changed-save-mine"
          @click.prevent="emit('answer', 'mine')"
        >
          {{ t('form.changed.saveMine') }}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
