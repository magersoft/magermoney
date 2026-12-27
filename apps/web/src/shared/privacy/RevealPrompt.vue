<script setup lang="ts">
/**
 * Ties the design system's mask to this tab's privacy state, and asks before
 * showing amounts where a person tried to type or save one while they are
 * hidden. Mounted once per account, first in its root, so nothing is drawn
 * before there is an answer.
 *
 * A yes shows amounts here and changes no setting. It does not repeat what the
 * person pressed: they look at the numbers first (`revealFirst`).
 */
import { computed, onScopeDispose, ref, watch } from 'vue';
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
  bindAmountPrivacy,
} from '@magermoney/ui';
import { focusQuietly } from '../layout/screen-focus';
import { usePrivacy } from './index';
import { useAmountsSwitch } from './use-amounts-switch';

const { t } = useI18n();
const privacy = usePrivacy();
const { ready } = useAmountsSwitch();

const asking = ref(false);
/* A dialog keeps the place in the body it was mounted at, and this one is mounted before any sheet. A new one each time stands over the sheet that asked. */
const asked = ref(0);
let afterwards: (() => void) | undefined;
let answered: (() => void) | undefined;

/*
 * Behind the closed screen nothing of this is in the document (ADR 0024). A mask put
 * on and off there would only replace the field the person was typing in, and lose
 * their place, so the last look waits, and the true one is back before it is drawn.
 */
const masked = computed<boolean>((before) =>
  privacy.closed.value ? (before ?? true) : privacy.masked.value,
);

/** The button of another question («Delete?») goes away with it, so it is no place to come back to. */
const control = (el: Element | null) => {
  const found = el?.closest<HTMLElement>('a, button, input, select, textarea') ?? null;
  return found?.closest('[role="alertdialog"]') ? null : found;
};
/* Safari does not focus a button that was pressed, so what was pressed is remembered here. */
let pressed: HTMLElement | null = null;
let askedFrom: HTMLElement | null = null;
const press = (event: Event) => {
  pressed = control(event.target as Element) ?? pressed;
};
document.addEventListener('click', press, true);
onScopeDispose(() => document.removeEventListener('click', press, true));

/** Back to where the person asked from, or to the name of the screen: never to nowhere. */
function goBack() {
  for (const place of [askedFrom, pressed]) {
    if (!place?.isConnected) continue;
    place.focus();
    if (document.activeElement === place) return;
  }
  const screen = document.querySelector('main');
  const name = screen?.querySelector('h1') ?? screen;
  if (name) focusQuietly(name);
}

onScopeDispose(
  bindAmountPrivacy({
    hidden: () => masked.value,
    label: () => t('privacy.hiddenAmount'),
    reveal: () => t('privacy.show'),
    ask(then) {
      afterwards = then;
      askedFrom = control(document.activeElement);
      asked.value++;
      asking.value = true;
    },
  }),
);

/* Shown some other way — the eye, another reveal — there is nothing left to ask. */
watch(privacy.masked, (masked) => {
  if (!masked) asking.value = false;
});

async function reveal() {
  answered = afterwards;
  await ready();
  privacy.revealHere();
  if (privacy.masked.value) answered = undefined;
}

/* The closing dialog hands the focus back last, so this is where the field that asked takes it. Safari never focused the button that was pressed, and would leave it on the sheet. */
function closed(event: Event) {
  event.preventDefault();
  if (answered) answered();
  else goBack();
  answered = undefined;
}
</script>

<template>
  <AlertDialog :key="asked" v-model:open="asking">
    <AlertDialogContent data-testid="reveal-amounts" @close-auto-focus="closed">
      <AlertDialogHeader>
        <AlertDialogTitle>{{ t('privacy.prompt.title') }}</AlertDialogTitle>
        <AlertDialogDescription>{{ t('privacy.prompt.body') }}</AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel class="min-h-11">
          {{ t('privacy.prompt.keep') }}
        </AlertDialogCancel>
        <AlertDialogAction class="min-h-11" @click="reveal">
          {{ t('privacy.prompt.show') }}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
