<script setup lang="ts">
/**
 * The screen an entity is written on — an account, a source, an expense, a
 * budget, a goal, an asset (X-3). A record of something that happened is a
 * sheet instead.
 *
 * It owns what all of them share: the name in the bar and in the heading, one
 * column of fields no wider than 32rem, the button in the bar's right-hand corner,
 * why the server refused, and what is shown while the record being edited is still
 * on its way. The fields are the screen's, and so is saving: this only says when it
 * was asked for.
 *
 * The button is there, and not under the last field, so that nobody scrolls a long
 * form to its end to save one change (TASK-194). It is the form's own button by the
 * form's id: Enter in a field presses it too.
 *
 * There is no «Cancel». The back button of the bar leaves, and leaving writes
 * nothing: with something written, it asks first (`LeaveGuard`).
 *
 * What there is to say about the save, why it failed or why it cannot be pressed
 * with no connection (Q-6), stands at the end of the form and is held at the foot of
 * what can be seen, over the pill or the keyboard, for as long as the end is further
 * down. So it is in sight from any place of the form, and no field moves when it
 * comes. What is typed stays where it is. Only a field with the cursor in it moves, and
 * only when they would lie over it. Where the words and a field do not both have room they
 * are not held: a refusal puts the keyboard away and is brought into view instead, and why
 * the button is held the shell says in two words under the bar (`heldBy`).
 *
 * So it does when the record is deleted from another device: the form cannot be
 * saved any more, but what was written in it is not taken away in mid-word.
 */
import { computed, nextTick, onScopeDispose, ref, useId, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { RouteLocationRaw } from 'vue-router';
import { useElementSize } from '@vueuse/core';
import {
  SkeletonFields,
  announce,
  askUnfinished,
  focusFirstInvalid,
  revealFirst,
} from '@magermoney/ui';
import type { RecordChangedError } from '@/shared/api/edits';
import { useOnline } from '@/shared/api/online';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { usePageAction, usePageTitle } from '@/shared/layout/page-bar';
import { keyboardUp, roomOver, seenHeight } from '@/shared/layout/view-edges';
import type { ScreenState } from '@/shared/query/screen-state';
import ChangedElsewhere from './ChangedElsewhere.vue';
import type { Say } from './changed-fields';
import LeaveGuard from './LeaveGuard.vue';
import SavedBefore from './SavedBefore.vue';
import type { FormDraft } from './use-draft';

defineOptions({ inheritAttrs: false });

const props = withDefaults(
  defineProps<{
    /** «Новый счёт», «Изменить счёт». */
    title: string;
    /**
     * What the button does, with the thing it does it to: «Создать счёт». It is the
     * button's name; the bar has room for the first word of it, «Создать», beside the
     * title that says the thing.
     */
    submitLabel: string;
    /** What the button says from the press until the form is gone: «Creating…», «Saving…». */
    pendingLabel: string;
    /** From `useDraft`: whether there is something here to lose, and whether its save is done with the form. */
    draft?: FormDraft | undefined;
    /** The form says itself that it was saved, in a toast. Else it is said to a screen reader alone. */
    tellsSaved?: boolean;
    /**
     * Whether the save sends an amount or a note. While they are hidden it then
     * starts by showing them; only a form that leaves them out says otherwise.
     */
    sendsHidden?: boolean;
    /** With no connection the save waits on the device (ADR 0012), so the button stays. */
    keptOffline?: boolean;
    /** A save is in flight: the button waits. */
    busy?: boolean;
    /** Something else is being done to the record (`useOneWrite`): the button is off, and not at work. */
    other?: boolean;
    /**
     * Why the save failed, in the person's language; empty while nothing has.
     * The words change when amounts are hidden: keep the failure, not its words.
     */
    error?: string | undefined;
    /**
     * The failure itself, of a save: that a new record is saved already, or that an
     * edited one was changed elsewhere, is asked about.
     */
    failure?: unknown;
    /** Where that record is changed, by its id. */
    savedAt?: ((id: string) => RouteLocationRaw) | undefined;
    /** What only this form knows of a changed value: the name behind an id. */
    says?: Say | undefined;
    /** From `useEdited`; a form of something new is always ready. */
    state?: ScreenState;
    retrying?: boolean;
    /** What did not load, when the record being edited did not. */
    problem?: string;
    /** What to say when there is no such record. */
    missing?: string;
  }>(),
  {
    draft: undefined,
    tellsSaved: false,
    sendsHidden: true,
    keptOffline: false,
    busy: false,
    other: false,
    error: undefined,
    failure: undefined,
    savedAt: undefined,
    says: undefined,
    state: 'ready',
    retrying: false,
    problem: '',
    missing: '',
  },
);
const emit = defineEmits<{ submit: []; retry: [] }>();
defineSlots<{
  default(): unknown;
  /** Under the fields, and never in the bar: «Завершить сегодня», «Удалить». */
  after?(): unknown;
  /** Where to go from a record that is not there. */
  missing?(): unknown;
}>();

usePageTitle(() => props.title);

const form = useTemplateRef<HTMLFormElement>('form');
const { t } = useI18n();
const online = useOnline();
/** The record was here and is not any more, and there is something of the person's over it. */
const filled = ref(false);
watch(
  () => props.state === 'ready',
  (ready) => (filled.value ||= ready),
  { immediate: true },
);
const orphaned = computed(
  () => props.state === 'missing' && filled.value && props.draft?.unsaved.value === true,
);
const shown = computed(() => (orphaned.value ? 'ready' : props.state));
const held = computed(() => orphaned.value || (!online.value && !props.keptOffline));
/** From the press until the form is gone, not only until the answer. */
const writing = computed(() => !props.other && (props.busy || props.draft?.held.value === true));
const formId = useId();
const heldId = useId();
const errorId = useId();
/* A save refused for this very reason has just said the same thing. */
const reason = computed(() => {
  if (orphaned.value) return props.error === t('form.gone') ? '' : t('form.gone');
  if (!held.value || props.error === t('offline.notSaved')) return '';
  /* Beside a refusal there is no room for more, and the field with the cursor needs it. */
  return props.error ? t('connection.offline') : t('form.offline');
});

/* There from the start: beside a long name it changes how the bar is laid, and the fields would jump. */
usePageAction(() =>
  shown.value === 'ready' || shown.value === 'loading'
    ? {
        label: props.submitLabel.split(' ')[0]!,
        ariaLabel: props.submitLabel,
        form: formId,
        disabled: held.value || props.other || shown.value === 'loading',
        pending: writing.value,
        pendingLabel: props.pendingLabel,
        describedBy: held.value ? (reason.value ? heldId : errorId) : undefined,
        heldBy:
          held.value && !fits.value
            ? t(orphaned.value ? 'form.goneShort' : 'connection.offline')
            : undefined,
        testid: 'form-submit',
      }
    : null,
);

const words = useTemplateRef<HTMLElement>('words');
const { width, height } = useElementSize(words, undefined, { box: 'border-box' });
const root = document.documentElement;
/**
 * Whether the words and a field both have room between the bar and the keyboard, or the
 * lower edge. Nothing else decides where the words are: not how wide the form is, nor
 * how large the text. With room they are held at the foot; without it they stand at the
 * end of the form.
 */
const fits = ref(true);
/** A refusal is on its way into view, and the keyboard goes to make room for it. */
let givingRoom = false;
/**
 * The browser brings a field into view as the cursor goes in. After that the words may
 * come, grow or rise, and the bar may come down over it with the top of what is seen.
 */
async function settle(refused = false) {
  if (!words.value) return;
  const active = document.activeElement;
  const field = active instanceof HTMLElement && form.value?.contains(active) ? active : null;
  const row = (field ?? form.value?.querySelector('input'))?.closest<HTMLElement>(
    '[data-field-shell]',
  );
  const need = (row ?? field)?.offsetHeight ?? 0;
  const inSight = fits.value;
  fits.value = !height.value || roomOver(words.value) - height.value >= need;
  /* Turned, or with a taller bar, the page lets the refusal go, and it must not go from sight. */
  if (inSight && !fits.value && props.error && !field) refused = true;
  root.style.setProperty('--form-word', `${fits.value ? Math.ceil(height.value) : 0}px`);
  if (refused && !fits.value && field && keyboardUp()) {
    givingRoom = true;
    field.blur();
    return;
  }
  await nextTick();
  if (refused && !fits.value) words.value?.scrollIntoView({ block: 'nearest' });
  else if (field && (height.value || keyboardUp())) {
    if (fits.value) row?.scrollIntoView({ block: 'nearest' });
    field.scrollIntoView({ block: 'nearest' });
  }
}
watch([width, height], () => settle());
watch(seenHeight, () => {
  void settle(givingRoom);
  givingRoom = false;
});
watch(
  [() => props.error, reason],
  ([error], [was]) => {
    /* Its size is told a moment later, and whether there is room depends on it. */
    height.value = words.value?.offsetHeight ?? 0;
    void settle(!!error && error !== was);
  },
  { flush: 'post' },
);
onScopeDispose(() => root.style.removeProperty('--form-word'));
/* The next screen says nothing of it, and whoever does not see it has only heard that it began. */
onScopeDispose(() => {
  if (!props.tellsSaved && props.draft?.taken()) announce(t('pending.saved'));
});

/** A date half written is known only to its control, so the fields are asked first. */
function somethingToLose(): boolean {
  if (!props.draft) return false;
  askUnfinished(form.value);
  return props.draft.unsaved.value;
}

async function press() {
  if (writing.value || props.other || held.value || (props.sendsHidden && !revealFirst())) return;
  askUnfinished(form.value);
  emit('submit');
  /* The screen has marked what is wrong by now, if anything is. */
  await toInvalid();
}
/** To the first wrong field; a form calls it itself when it is the server that found one. */
async function toInvalid() {
  await nextTick();
  focusFirstInvalid(form.value);
}
defineExpose({ toInvalid });

function openSaved(id: string) {
  if (props.savedAt) void props.draft?.leave(props.savedAt(id));
}

function saveMine(changed: RecordChangedError) {
  props.draft?.saw(changed);
  void press();
}
function keepTheirs(changed: RecordChangedError) {
  props.draft?.takeTheirs(changed);
  void press();
}
</script>

<template>
  <section class="flex w-full max-w-lg flex-col gap-6 pb-8">
    <!--
      The bar says this on a phone, so the screen does not say it twice. A wide
      window's bar carries the tab links instead, and the heading comes back —
      it stays in the document either way, for whoever is listening.
    -->
    <h1 class="sr-only text-2xl font-semibold tracking-[-0.01em] md:not-sr-only">
      {{ props.title }}
    </h1>

    <template v-if="shown === 'missing'">
      <p class="text-muted-foreground text-sm">
        {{ props.missing }}
      </p>
      <slot name="missing" />
    </template>
    <SkeletonFields v-else-if="shown === 'loading'" />
    <ReadProblem
      v-else-if="shown !== 'ready'"
      :state="shown"
      :title="props.problem"
      :pending="props.retrying"
      @retry="emit('retry')"
    />

    <div v-else class="@container/form flex flex-col gap-6">
      <!-- `novalidate`: the browser stops at the first field and speaks its own language. -->
      <form
        :id="formId"
        ref="form"
        novalidate
        class="flex flex-col gap-6"
        v-bind="$attrs"
        @submit.prevent="press"
      >
        <slot />
      </form>
      <!-- With large text a word is wider than a small phone: a button grows instead. -->
      <div
        v-if="$slots.after && !orphaned"
        class="border-line flex flex-col gap-2 border-t pt-4 [&_[data-slot=button]]:h-auto [&_[data-slot=button]]:whitespace-normal"
      >
        <slot name="after" />
      </div>
      <!--
        Last of all, so that its coming moves nothing, a «Delete» under the finger
        included. The live line is there from the start, to be heard as it fills in.
        No transition: with less motion every change is one of a tick, and the words
        would be measured before their padding has come.
      -->
      <div
        ref="words"
        class="bottom-[calc(var(--page-foot)+8px)] z-10 flex flex-col gap-2 text-sm leading-[min(1.43em,1rem+4px)] transition-none"
        :class="[
          fits ? 'sticky' : 'static',
          (props.error || reason) &&
            'bg-surface-raised shadow-card border-line rounded-xl border px-[12px] py-[10px]',
        ]"
        data-testid="form-words"
      >
        <p v-if="props.error" :id="errorId" role="alert" class="text-destructive">
          {{ props.error }}
        </p>
        <p :id="heldId" role="status" class="text-ink empty:-mt-2" data-testid="form-offline">
          {{ reason }}
        </p>
      </div>
      <SavedBefore :failure="props.failure" @open="openSaved($event.id)" @another="press" />
      <ChangedElsewhere
        :failure="props.failure"
        :say="props.says"
        @mine="saveMine"
        @theirs="keepTheirs"
      />
      <LeaveGuard
        :when="somethingToLose"
        :sending="() => props.draft?.maybeSaved.value === true"
        @away="props.draft?.away($event)"
      />
    </div>
  </section>
</template>
