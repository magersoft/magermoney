<script setup lang="ts">
/**
 * Asks before a form with something written in it is left behind: by a tab, by
 * the way back, by the browser's own Back. One question for every form, so that
 * leaving never means one thing here and another there.
 *
 * It is on the router rather than in the component: `onBeforeRouteLeave` only
 * fires for the component the route itself resolved to, and the screens here are
 * reached through an async wrapper.
 *
 * It says nothing of what was typed, nor where: amounts may be hidden, and the
 * question is asked over them all the same. After «stay» the person is back in
 * the place they were in.
 *
 * Never in the way of the session. A screen without one goes to sign-in at once
 * (ADR 0015), and nobody is there to answer.
 */
import { onScopeDispose, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { useAskedFrom } from '@/shared/layout/asked-from';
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

/** A getter: a save and the move after it happen in one go, before a prop would arrive. */
const props = defineProps<{ when: () => boolean }>();

const { t } = useI18n();
const router = useRouter();

const { remember, goBack } = useAskedFrom();

const asking = ref(false);
/* A new dialog each time stands over whatever has been opened since the form was. */
const asked = ref(0);
/** The move the question is about, made again once the answer is «leave». */
let leave: (() => void) | undefined;
let leaving = false;
function answer(go: boolean): void {
  const move = leave;
  leave = undefined;
  asking.value = false;
  if (!go || !move) return;
  leaving = true;
  move();
}

/*
 * The move is refused at once and not held until the answer: the address is the
 * form's while its question is open, and Back pressed over the question has one
 * step to undo and not two.
 */
let steps: number | undefined;
onScopeDispose(
  router.options.history.listen((_to, _from, { delta }) => {
    steps = delta;
  }),
);
onScopeDispose(
  router.beforeEach((to, from) => {
    const back = steps;
    steps = undefined;
    if (leaving) return true;
    const open = asking.value;
    answer(false);
    if (!props.when() || to.meta.public || to.path === from.path) return true;
    /* Back is what a phone closes a question with. */
    if (open && back) return false;
    remember();
    asked.value++;
    asking.value = true;
    leave = () => (back ? router.go(back) : void router.push(to.fullPath));
    return false;
  }),
);
onScopeDispose(
  router.afterEach(() => {
    leaving = false;
  }),
);

/* Gone with the form there is nothing to go back to: the next screen takes the focus. */
let gone = false;
onScopeDispose(() => {
  gone = true;
});
function closed(event: Event): void {
  event.preventDefault();
  if (!gone && !leaving && !asking.value) goBack();
}
</script>

<template>
  <!-- Escape is an answer too, and there is no other way out but the two buttons. -->
  <AlertDialog :key="asked" :open="asking">
    <AlertDialogContent @close-auto-focus="closed" @escape-key-down="answer(false)">
      <AlertDialogHeader>
        <AlertDialogTitle>{{ t('form.leaveTitle') }}</AlertDialogTitle>
        <AlertDialogDescription>{{ t('form.leaveBody') }}</AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel class="min-h-11" data-testid="form-stay" @click="answer(false)">
          {{ t('form.stay') }}
        </AlertDialogCancel>
        <AlertDialogAction class="min-h-11" data-testid="form-leave" @click="answer(true)">
          {{ t('form.leave') }}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
