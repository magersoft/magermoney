<script setup lang="ts">
/**
 * The usual categories, under the field they fill in. A tap writes the name
 * there, a tap on the one that is in it takes it out: the field is the answer,
 * and these only save typing it.
 *
 * One stop for the Tab key, the arrows go along the row: between a category
 * and its limit there is one press, not eight. Walking past a chip picks
 * nothing, so that a name already typed is not lost on the way.
 */
import { computed, nextTick, ref, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { CategoryChip } from '@magermoney/ui';
import { isCategory, type SuggestedCategory } from '../domain/palette';

const { categories } = defineProps<{ categories: readonly SuggestedCategory[] }>();
const name = defineModel<string>({ required: true });

const { t } = useI18n();
const row = useTemplateRef<HTMLElement>('row');
/** Where the arrows have led; before that the stop is the chosen one, or the first. */
const walked = ref<number>();
const stop = computed(
  () =>
    walked.value ??
    Math.max(
      0,
      categories.findIndex((c) => isCategory(c, name.value)),
    ),
);

function walk(event: KeyboardEvent) {
  const last = categories.length - 1;
  const at = stop.value;
  const to = {
    ArrowRight: at === last ? 0 : at + 1,
    ArrowLeft: at === 0 ? last : at - 1,
    Home: 0,
    End: last,
  }[event.key];
  if (to === undefined) return;
  event.preventDefault();
  walked.value = to;
  void nextTick(() => row.value?.querySelectorAll('button')[to]?.focus());
}
/** Coming back, the row starts from what is chosen again. */
function left({ relatedTarget }: FocusEvent) {
  if (!row.value?.contains(relatedTarget as Node | null)) walked.value = undefined;
}
</script>

<template>
  <!-- On a phone one line that runs off the edge: the limit under it stays in sight. -->
  <div
    ref="row"
    role="toolbar"
    :aria-label="t('budgets.form.suggested')"
    class="-mx-4 flex gap-2 overflow-x-auto scroll-px-4 px-4 py-1 [scrollbar-width:none] md:mx-0 md:flex-wrap md:overflow-visible md:px-0"
    data-testid="budget-suggestions"
    @keydown="walk"
    @focusout="left"
  >
    <CategoryChip
      v-for="(c, i) in categories"
      :key="c.key"
      class="shrink-0"
      :label="c.name"
      :emoji="c.emoji"
      :selected="isCategory(c, name)"
      :tabindex="i === stop ? 0 : -1"
      :data-testid="`budget-chip-${c.key}`"
      @update:selected="name = $event ? c.name : ''"
    />
  </div>
</template>
