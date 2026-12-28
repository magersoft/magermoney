<script setup lang="ts">
/**
 * The screen an entity is written on — an account, a source, an expense, a
 * budget, a goal, an asset (X-3). A record of something that happened is a
 * sheet instead.
 *
 * It owns what all of them share: the name in the bar and in the heading, one
 * column of fields no wider than 32rem, the button as the last thing in it, why
 * the server refused above that button, and what is shown while the record
 * being edited is still on its way. The fields are the screen's, and so is
 * saving: this only says when it was asked for.
 *
 * There is no «Cancel». The back button of the bar leaves, and leaving writes
 * nothing: with something written, it asks first (`LeaveGuard`).
 *
 * With no connection a save that cannot wait for one is not offered, and the
 * line above the button says why (Q-6). What is typed stays where it is.
 *
 * So it does when the record is deleted from another device: the form cannot be
 * saved any more, but what was written in it is not taken away in mid-word.
 */
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { RouteLocationRaw } from 'vue-router';
import { askUnfinished, Button, focusFirstInvalid, revealFirst, Skeleton } from '@magermoney/ui';
import { LoaderCircleIcon } from '@lucide/vue';
import type { RecordChangedError } from '@/shared/api/edits';
import { useOnline } from '@/shared/api/online';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { usePageTitle } from '@/shared/layout/page-bar';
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
    /** What the button does, with the thing it does it to: «Создать счёт». */
    submitLabel: string;
    /** From `useDraft`: whether there is something here to lose, and whether its save is done with the form. */
    draft?: FormDraft | undefined;
    /**
     * Whether the save sends an amount or a note. While they are hidden it then
     * starts by showing them; only a form that leaves them out says otherwise.
     */
    sendsHidden?: boolean;
    /** With no connection the save waits on the device (ADR 0012), so the button stays. */
    keptOffline?: boolean;
    /** A save is in flight. The word stays, the button is held. */
    busy?: boolean;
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
    sendsHidden: true,
    keptOffline: false,
    busy: false,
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
  /** Under the button, quieter than it: «Завершить сегодня», «Удалить». */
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
const writing = computed(() => props.busy || props.draft?.held.value === true);
const heldId = useId();
const errorId = useId();
/* A save refused for this very reason has just said the same thing. */
const reason = computed(() => {
  if (orphaned.value) return props.error === t('form.gone') ? '' : t('form.gone');
  return held.value && props.error !== t('offline.notSaved') ? t('form.offline') : '';
});

/** A date half written is known only to its control, so the fields are asked first. */
function somethingToLose(): boolean {
  if (!props.draft) return false;
  askUnfinished(form.value);
  return props.draft.unsaved.value;
}

async function press() {
  if (writing.value || held.value || (props.sendsHidden && !revealFirst())) return;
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

/*
 * A button that is held loses the focus, and after a refusal the person would
 * be back at the top of the document, looking for the button they just pressed.
 */
const pressed = ref(false);
watch(
  writing,
  async (busy) => {
    const button = form.value?.querySelector<HTMLElement>('[type="submit"]');
    if (busy) {
      pressed.value = document.activeElement === button;
      return;
    }
    await nextTick();
    if (pressed.value && document.activeElement === document.body) button?.focus();
  },
  { flush: 'sync' },
);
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
    <div v-else-if="shown === 'loading'" class="flex flex-col gap-2">
      <Skeleton v-for="n in 4" :key="n" class="h-14 w-full rounded-lg" />
    </div>
    <ReadProblem
      v-else-if="shown !== 'ready'"
      :state="shown"
      :title="props.problem"
      :pending="props.retrying"
      @retry="emit('retry')"
    />

    <div v-else class="flex flex-col gap-6">
      <!-- `novalidate`: the browser stops at the first field and speaks its own language. -->
      <form
        ref="form"
        novalidate
        class="flex flex-col gap-6"
        v-bind="$attrs"
        @submit.prevent="press"
      >
        <slot />

        <div class="flex flex-col gap-3">
          <p v-if="props.error" :id="errorId" role="alert" class="text-destructive text-sm">
            {{ props.error }}
          </p>
          <!-- Always there, so that a screen reader hears it fill in. -->
          <p
            :id="heldId"
            role="status"
            class="text-ink text-sm empty:-mb-3"
            data-testid="form-offline"
          >
            {{ reason }}
          </p>
          <Button
            type="submit"
            size="lg"
            class="h-auto min-h-12 w-full rounded-xl text-base whitespace-normal"
            :disabled="writing || held"
            :aria-describedby="held ? (reason ? heldId : errorId) : undefined"
            :aria-busy="writing ? 'true' : undefined"
            data-testid="form-submit"
          >
            <LoaderCircleIcon
              v-if="writing"
              aria-hidden="true"
              class="size-5 animate-spin motion-reduce:animate-none"
            />
            {{ props.submitLabel }}
          </Button>
        </div>
      </form>
      <!-- With large text a word is wider than a small phone: the button grows instead. -->
      <div
        v-if="$slots.after && !orphaned"
        class="border-line flex flex-col gap-2 border-t pt-4 [&_[data-slot=button]]:h-auto [&_[data-slot=button]]:whitespace-normal"
      >
        <slot name="after" />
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
