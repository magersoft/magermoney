<script setup lang="ts">
/**
 * What a bottom sheet shows while its own code is on the way, and when it did
 * not arrive. It is a sheet itself, because it stands where a sheet was asked
 * for: it opens with the sheet's open state and closes every way a sheet
 * closes — the cross, Escape, a tap outside, a swipe down — so the person is
 * never left with a block on the page that only a reload takes away.
 *
 * The panel copies the quick-action sheet's frame (surface, width, corners,
 * the 44px cross) so swapping one for the other in the "+" does not change the
 * shape under the thumb. The default slot is for whatever the caller keeps
 * working while its form is missing, such as the segment that leads to the
 * other kinds of operation; with it the panel has the height the form will have.
 */
import { ref, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { XIcon } from '@lucide/vue';
import {
  Button,
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
  Skeleton,
} from '@magermoney/ui';
import ReloadButton from './ReloadButton.vue';

const props = defineProps<{
  open: boolean;
  /** The name of the sheet that is missing, so the person knows which one failed. */
  title: string;
  state: 'loading' | 'failed' | 'late';
  list?: boolean;
  draft?: string;
}>();
const emit = defineEmits<{ 'update:open': [open: boolean]; return: [kind: string] }>();

const { t } = useI18n();
const asking = ref(false);
const heading = computed(() => {
  if (props.list) return props.state === 'late' ? t('unsaved.slow') : t('unsaved.failed');
  return props.state === 'late' ? t('sheet.slow') : t('sheet.failed');
});
const hint = computed(() => {
  if (props.list) return t('unsaved.kept');
  return props.state === 'late' ? t('sheet.slowHint') : t('sheet.hint');
});
</script>

<template>
  <Sheet :open="props.open" @update:open="emit('update:open', $event)">
    <!--
      The sheet's padding starts below the grip, which SheetContent draws
      8px down: the same distance the quick-action sheet keeps. While loading
      there is nothing to describe, and `aria-describedby` handed over as
      undefined drops the attribute: not an empty one, and not reka's id for a
      description that is not there. Once failed, reka points it at the alert.
    -->
    <SheetContent
      side="bottom"
      :show-close-button="false"
      v-bind="props.state !== 'loading' ? {} : { 'aria-describedby': undefined }"
      data-testid="sheet-fallback"
      class="bg-surface-raised text-ink mx-auto max-h-[92dvh] w-full max-w-lg gap-4 overflow-y-auto rounded-t-2xl border-t-0 px-4 pt-0 pb-[max(1rem,env(safe-area-inset-bottom))]"
      :class="$slots.default && 'h-[min(92dvh,48rem)]'"
    >
      <header class="flex items-start justify-between gap-3">
        <SheetTitle class="text-ink" :class="$slots.default && 'sr-only'">
          {{ props.title }}
        </SheetTitle>
        <span
          v-if="$slots.default"
          class="min-w-0 text-base font-medium break-words hyphens-auto"
          aria-hidden="true"
          >{{ t('quick.type') }}</span
        >
        <SheetClose as-child>
          <button
            type="button"
            data-testid="sheet-fallback-close"
            :class="$slots.default && 'max-w-[52px]'"
            :aria-label="t('sheet.close')"
            class="text-muted-foreground hover:bg-surface-sunken hover:text-ink focus-visible:outline-ring -mt-2 -mr-2 grid size-11 shrink-0 place-items-center rounded-full outline-offset-2 focus-visible:outline-2"
          >
            <XIcon aria-hidden="true" class="size-5" />
          </button>
        </SheetClose>
      </header>

      <slot />

      <template v-if="props.state !== 'loading'">
        <!-- The dialog's description as well as an alert: read on arrival, and announced if it replaces the skeleton. -->
        <SheetDescription as="div" role="alert" class="text-ink flex flex-col gap-1 py-4">
          <p class="text-base font-medium">
            {{ heading }}
          </p>
          <p class="text-muted-foreground text-sm">
            {{ hint }}
          </p>
        </SheetDescription>
        <template v-if="asking && props.draft">
          <p role="alert">
            {{ t('update.warning') }}
          </p>
          <Button
            size="lg"
            type="button"
            class="min-h-12 w-full"
            data-testid="return-to-draft"
            @click="emit('return', props.draft)"
          >
            {{ t('sheet.return') }}
          </Button>
          <ReloadButton
            variant="outline"
            size="lg"
            class="min-h-12 w-full"
            data-testid="confirm-reload"
          />
        </template>
        <Button
          v-else-if="props.draft"
          type="button"
          size="lg"
          class="min-h-12 w-full"
          data-testid="route-reload"
          @click="asking = true"
        >
          {{ t('route.reload') }}
        </Button>
        <ReloadButton v-else size="lg" class="min-h-12 w-full" data-testid="route-reload" />
      </template>

      <!-- The shape of a form on its way: the amount, then its rows. -->
      <div v-else role="status" aria-live="polite" class="flex flex-col gap-2">
        <span class="sr-only">{{ props.list ? t('unsaved.loading') : t('sheet.loading') }}</span>
        <Skeleton class="h-14 w-40" />
        <Skeleton class="h-14 w-full rounded-lg" />
        <Skeleton class="h-14 w-full rounded-lg" />
        <Skeleton class="h-14 w-full rounded-lg" />
      </div>
    </SheetContent>
  </Sheet>
</template>
