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
 * nothing.
 */
import { nextTick, ref, useTemplateRef, watch } from 'vue';
import { Button, revealFirst, Skeleton } from '@magermoney/ui';
import { LoaderCircleIcon } from '@lucide/vue';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { usePageTitle } from '@/shared/layout/page-bar';
import type { ScreenState } from '@/shared/query/screen-state';

defineOptions({ inheritAttrs: false });

const props = withDefaults(
  defineProps<{
    /** «Новый счёт», «Изменить счёт». */
    title: string;
    /** What the button does, with the thing it does it to: «Создать счёт». */
    submitLabel: string;
    /** A save is in flight. The word stays, the button is held. */
    busy?: boolean;
    /** Why the save failed, in the person's language; empty while nothing has. */
    error?: string | undefined;
    /** From `useEdited`; a form of something new is always ready. */
    state?: ScreenState;
    retrying?: boolean;
    /** What did not load, when the record being edited did not. */
    problem?: string;
    /** What to say when there is no such record. */
    missing?: string;
  }>(),
  {
    busy: false,
    error: undefined,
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

async function press() {
  if (props.busy || !revealFirst()) return;
  emit('submit');
  /* The screen has marked what is wrong by now, if anything is. */
  await nextTick();
  form.value?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
}

/*
 * A button that is held loses the focus, and after a refusal the person would
 * be back at the top of the document, looking for the button they just pressed.
 */
const pressed = ref(false);
watch(
  () => props.busy,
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

    <template v-if="props.state === 'missing'">
      <p class="text-muted-foreground text-sm">
        {{ props.missing }}
      </p>
      <slot name="missing" />
    </template>
    <div v-else-if="props.state === 'loading'" class="flex flex-col gap-2">
      <Skeleton v-for="n in 4" :key="n" class="h-14 w-full rounded-lg" />
    </div>
    <ReadProblem
      v-else-if="props.state !== 'ready'"
      :state="props.state"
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
          <p v-if="props.error" role="alert" class="text-destructive text-sm">
            {{ props.error }}
          </p>
          <Button
            type="submit"
            size="lg"
            class="min-h-12 w-full rounded-xl text-base whitespace-normal"
            :disabled="props.busy"
            :aria-busy="props.busy ? 'true' : undefined"
            data-testid="form-submit"
          >
            <LoaderCircleIcon
              v-if="props.busy"
              aria-hidden="true"
              class="size-5 animate-spin motion-reduce:animate-none"
            />
            {{ props.submitLabel }}
          </Button>
        </div>
      </form>
      <div v-if="$slots.after" class="border-line flex flex-col gap-2 border-t pt-4">
        <slot name="after" />
      </div>
    </div>
  </section>
</template>
