<script setup lang="ts">
/**
 * An answer was lost, and the person changed what they had typed and pressed
 * again, or wrote the same anew in a form opened afresh: the first try is saved,
 * with the values it had. Writing one more record is a thing to ask about and
 * never to do by itself, so every such press ends in this question, however many
 * there are.
 *
 * It takes any failure and asks about this one alone. It stands in the form from
 * the start: the button that was pressed is where the person comes back to. A
 * form that leaves in a way of its own listens to `open`; a sheet gives `to`.
 *
 * It names no amount: they may be hidden, and the question is asked all the same.
 */
import { computed, inject, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { routerKey, type RouteLocationRaw } from 'vue-router';
import type { SavedBefore } from '@magermoney/contracts';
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
import { SavedBeforeError } from '@/shared/api/idempotency';
import { useAskedFrom } from '@/shared/layout/asked-from';

const props = defineProps<{
  failure: unknown;
  /** Where the saved record is to be seen and put right. */
  to?: (saved: SavedBefore) => RouteLocationRaw;
  /** Why there cannot be one more, where there cannot: it is not offered then. */
  only?: string | undefined;
}>();
const emit = defineEmits<{
  /** To the saved record: what is written here is left. */
  open: [saved: SavedBefore];
  /** One more record, under a key of its own: send it again. */
  another: [];
}>();

const { t } = useI18n();
/* A sheet mounted by itself has none, and only `to` needs it. */
const router = inject(routerKey, undefined);
const { remember, goBack } = useAskedFrom();

const before = computed(() =>
  props.failure instanceof SavedBeforeError ? props.failure : undefined,
);
/** What is saved, and what can be done about it: only what the question has a button for. */
const body = computed(() => {
  const same = before.value?.same;
  const next =
    props.only ?? t(`form.savedBefore.${same ? 'twin' : before.value?.saved ? 'fix' : 'find'}`);
  return `${t(`form.savedBefore.${same ? 'same' : 'changed'}`)} ${next}`;
});
const asking = ref(false);
watch(
  before,
  (failure) => {
    asking.value = false;
    if (!failure) return;
    remember();
    asking.value = true;
  },
  { immediate: true },
);

let away = false;
/** What is left to do once the question is gone. */
let next: (() => void) | undefined;
function open(saved: SavedBefore) {
  away = true;
  asking.value = false;
  before.value?.settle();
  emit('open', saved);
  if (props.to) void router?.push(props.to(saved));
}
/*
 * Asked again at the answer: amounts may have been hidden while the question
 * stood open. It is sent from the button the person comes back to: sent from
 * under the question, a quick answer closes the sheet first, and the question,
 * going last, takes the focus from where the sheet has just put it.
 */
function another() {
  const failure = before.value;
  if (!failure || !revealFirst()) return;
  asking.value = false;
  next = () => {
    failure.settle();
    emit('another');
  };
}
function closed(event: Event) {
  event.preventDefault();
  if (!away) goBack();
  next?.();
  next = undefined;
}
</script>

<template>
  <AlertDialog :open="asking" @update:open="asking = $event">
    <AlertDialogContent data-testid="saved-before" @close-auto-focus="closed">
      <AlertDialogHeader>
        <AlertDialogTitle>{{ t('form.savedBefore.title') }}</AlertDialogTitle>
        <AlertDialogDescription>{{ body }}</AlertDialogDescription>
      </AlertDialogHeader>
      <!-- Three answers in words do not fit in a row. -->
      <AlertDialogFooter class="sm:flex-col-reverse">
        <AlertDialogCancel class="min-h-11" data-testid="saved-before-back">
          {{ t('form.savedBefore.back') }}
        </AlertDialogCancel>
        <AlertDialogAction
          v-if="props.only === undefined"
          variant="outline"
          class="min-h-11"
          data-testid="saved-before-another"
          @click.prevent="another"
        >
          {{ t('form.savedBefore.another') }}
        </AlertDialogAction>
        <!-- An older server does not say which one it is. -->
        <AlertDialogAction
          v-if="before?.saved"
          class="min-h-11"
          data-testid="saved-before-open"
          @click="open(before.saved)"
        >
          {{ t('form.savedBefore.open') }}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
