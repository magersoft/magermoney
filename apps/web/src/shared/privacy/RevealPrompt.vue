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

/*
 * A held Enter repeats itself, and a button takes every repeat for a press. The
 * question takes the focus and gives it back within one such press, so the
 * repeats would answer it, or press the button that asked and save what nobody
 * has looked at. From the question on, only a new press counts.
 */
let stopHeld = () => {};
function ignoreHeldEnter() {
  stopHeld();
  const onDown = (event: KeyboardEvent) => {
    if (!event.repeat) return stopHeld();
    if (event.key !== 'Enter') return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const onUp = (event: KeyboardEvent) => event.key === 'Enter' && !asking.value && stopHeld();
  stopHeld = () => {
    window.removeEventListener('keydown', onDown, true);
    window.removeEventListener('keyup', onUp, true);
  };
  window.addEventListener('keydown', onDown, true);
  window.addEventListener('keyup', onUp, true);
}
onScopeDispose(() => stopHeld());

onScopeDispose(
  bindAmountPrivacy({
    hidden: () => masked.value,
    label: () => t('privacy.hiddenAmount'),
    reveal: () => t('privacy.show'),
    ask(then) {
      afterwards = then;
      askedFrom = control(document.activeElement);
      ignoreHeldEnter();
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
  ignoreHeldEnter();
  answered = afterwards;
  await ready();
  privacy.revealHere();
  if (privacy.masked.value) answered = undefined;
}

/** The nearest thing a person can go on from: a field of the same form or sheet, or else its first button. */
function near(place: HTMLElement) {
  const around = place.closest('[role="dialog"], form, main');
  for (const what of ['input, select, textarea', 'button, a[href]'])
    for (const element of around?.querySelectorAll<HTMLElement>(what) ?? [])
      if (!element.matches(':disabled') && element.tabIndex >= 0) return element;
  return undefined;
}

/**
 * Back to where the person asked from, or to the name of the screen: never to
 * nowhere. A button that asked may be disabled by now — over an amount that is
 * missing — and cannot take the focus itself.
 */
function goBack() {
  for (const asker of [askedFrom, pressed]) {
    if (!asker?.isConnected) continue;
    const place = asker.matches(':disabled') ? near(asker) : asker;
    place?.focus();
    if (place && document.activeElement === place) return;
  }
  const screen = document.querySelector('main');
  const name = screen?.querySelector('h1') ?? screen;
  if (name) focusQuietly(name);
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
        <AlertDialogCancel class="min-h-11" @click="ignoreHeldEnter">
          {{ t('privacy.prompt.keep') }}
        </AlertDialogCancel>
        <AlertDialogAction class="min-h-11" @click="reveal">
          {{ t('privacy.prompt.show') }}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
