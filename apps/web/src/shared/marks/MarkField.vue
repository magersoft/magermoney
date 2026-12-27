<script setup lang="ts">
/**
 * The mark of a goal or an asset, in its form: the disc itself, beside the
 * name, as the button that changes it. The disc is the preview, so there is
 * nothing to imagine, and the word under it says that it is there to be
 * changed; tapping it opens a sheet with the two choices and the
 * disc again, large, on top.
 *
 * Nothing is saved from here. The choice lives in the form until the form is
 * saved, the same as the name next to it — the sheet is only a bigger place to
 * make it, because twenty-five emoji do not fit in a form row.
 *
 * Shared rather than owned by either module: goals and assets are marked the
 * same way on purpose, and neither may import the other's screens.
 */
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { SmilePlusIcon } from '@lucide/vue';
import {
  Button,
  MarkDisc,
  MarkPicker,
  Sheet,
  SheetContent,
  SheetTitle,
  type MarkPickerLabels,
} from '@magermoney/ui';
import { MARK_COLORS, type MarkColor } from '@magermoney/domain';
import { MARK_EMOJI_CHOICES } from './emoji';

/* Two roots, the button and its sheet: what a form puts on this belongs to the button. */
defineOptions({ inheritAttrs: false });
const props = defineProps<{ name: string }>();
const emoji = defineModel<string | null>('emoji', { default: null });
const color = defineModel<MarkColor | null>('color', { default: null });

const { t } = useI18n();
const open = ref(false);

const labels = computed<MarkPickerLabels>(() => ({
  emoji: t('marks.emoji'),
  color: t('marks.color'),
  initial: t('marks.initial'),
  none: t('marks.none'),
  colors: Object.fromEntries(MARK_COLORS.map((c) => [c, t(`marks.colors.${c}`)])),
}));
</script>

<template>
  <button
    v-bind="$attrs"
    type="button"
    class="flex shrink-0 flex-col items-center gap-1 self-start rounded-lg outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
    data-testid="mark-open"
    :aria-label="t('marks.open')"
    :title="t('marks.open')"
    @click="open = true"
  >
    <span class="relative">
      <MarkDisc
        :emoji="emoji"
        :color="color"
        :name="props.name"
        :class="['size-11 text-lg', emoji || color ? 'shadow-card' : 'border-input border']"
      />
      <!-- An empty disc says nothing about being a button; a letter or an emoji takes this place. -->
      <SmilePlusIcon
        v-if="!emoji && !color && props.name.trim() === ''"
        aria-hidden="true"
        class="text-muted-foreground absolute inset-0 m-auto size-5"
      />
    </span>
    <span class="text-muted-foreground text-xs">{{ t('marks.emoji') }}</span>
  </button>

  <Sheet v-model:open="open">
    <SheetContent
      side="bottom"
      :aria-describedby="undefined"
      class="mx-auto max-h-[92dvh] w-full max-w-lg gap-0 rounded-t-2xl"
      data-testid="mark-sheet"
      :close-label="t('sheet.close')"
    >
      <div class="px-4 pt-4 pb-2">
        <SheetTitle class="text-base font-medium">
          {{ t('marks.title') }}
        </SheetTitle>
      </div>

      <div class="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-4 pt-2 pb-4">
        <MarkDisc
          :emoji="emoji"
          :color="color"
          :name="props.name"
          class="shadow-card size-20 self-center text-3xl"
          data-testid="mark-preview"
        />
        <MarkPicker
          v-model:emoji="emoji"
          v-model:color="color"
          :name="props.name"
          :emojis="MARK_EMOJI_CHOICES"
          :labels="labels"
        />
      </div>

      <div class="border-line border-t px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <Button class="min-h-11 w-full rounded-xl" data-testid="mark-done" @click="open = false">
          {{ t('marks.done') }}
        </Button>
      </div>
    </SheetContent>
  </Sheet>
</template>
