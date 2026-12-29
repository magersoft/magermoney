<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch, useTemplateRef } from 'vue';
import { XIcon } from '@lucide/vue';
import { useEventListener, useResizeObserver } from '@vueuse/core';
import { useI18n } from 'vue-i18n';
import type { ExpenseCategoryDto, ExpenseDto, MoveExpenses } from '@magermoney/contracts';
import { Button, InputRow, Portal, SelectRow, revealFirst, amountsHidden } from '@magermoney/ui';
import { useWriteHold } from '@/shared/forms';
import { useOnline } from '@/shared/api/online';
import { keyboardUp, roomOver } from '@/shared/layout/view-edges';
import { ApiError } from '@/shared/api/client';
import { errorKeyFor } from '@/shared/api/error-messages';
import { useMoveExpenses } from '../application/use-category-mutations';
import { namedCategory, useCategoryChoices } from './category-choices';
import ExpenseCategories from './ExpenseCategories.vue';

const props = defineProps<{
  categories: ExpenseCategoryDto[];
  expenses: ExpenseDto[];
  order: string[];
  collapsed: boolean;
}>();
const emit = defineEmits<{ fold: [] }>();
const { t } = useI18n();
const online = useOnline();
const manage = ref(false);
const chosen = shallowRef<ExpenseDto[]>([]);
const selecting = ref(false);
const target = ref(''),
  name = ref('');
const undo = shallowRef<MoveExpenses>();
const issue = ref('');
const selectButton = useTemplateRef<HTMLButtonElement>('selectButton');
const undoButton = useTemplateRef<{ $el: HTMLElement }>('undoButton');
const doneButton = useTemplateRef<HTMLButtonElement>('doneButton');
const refused = computed(() => issue.value === 'expenses.categories.undoChanged');
function restoreFocus() {
  void nextTick(() => {
    const button = undoButton.value?.$el ?? doneButton.value ?? selectButton.value;
    if (button?.isConnected) button.focus();
  });
}
function closePanel() {
  undo.value = undefined;
  reset();
  restoreFocus();
}
const move = useMoveExpenses();
const hold = useWriteHold('expense', () => true);
const { held } = hold;
const used = computed(() => new Set(props.expenses.map((e) => e.categoryId)));
const byPlan = computed(() => {
  const rank = (c: ExpenseCategoryDto) =>
    props.order.indexOf(c.id) === -1 ? Infinity : props.order.indexOf(c.id);
  return [...props.categories].sort((a, b) => rank(a) - rank(b) || a.sortOrder - b.sortOrder);
});
const { ordered, options: choices, suggestions, presets } = useCategoryChoices(() => byPlan.value);
// A refresh after a name conflict replaces the selected suggestion with a real option.
watch(presets, (current) => {
  const saved = current.find((s) => s.key === target.value)?.id;
  if (saved) target.value = saved;
});
const options = computed(() => [
  ...choices.value,
  { value: 'new', label: t('expenses.categories.new') },
]);
const destination = computed(() => {
  const typed =
    target.value === 'new'
      ? name.value.trim()
      : suggestions.value.find((s) => s.key === target.value)?.name;
  if (typed) return namedCategory(props.categories, typed) ?? { name: typed, id: undefined };
  return props.categories.find((c) => c.id === target.value);
});
const changed = computed(() =>
  chosen.value.some(
    (e) => !e.version || !props.expenses.some((d) => d.id === e.id && e.version === d.version),
  ),
);
const ready = computed(
  () =>
    online.value &&
    !held.value &&
    !changed.value &&
    chosen.value.length > 0 &&
    destination.value !== undefined &&
    chosen.value.some((e) => e.categoryId !== destination.value?.id),
);
function reset() {
  selecting.value = false;
  chosen.value = [];
  name.value = target.value = issue.value = '';
}
watch(amountsHidden, (hidden) => {
  if (hidden) reset();
});
function toggle(id: string) {
  if (held.value) return;
  const row = props.expenses.find((e) => e.id === id);
  if (row)
    chosen.value = chosen.value.some((e) => e.id === id)
      ? chosen.value.filter((e) => e.id !== id)
      : [...chosen.value, row];
}
/**
 * The panel is held in sight over the list only where a whole row still fits between the
 * bar and it. The name of a new category is counted from the start, so that choosing one
 * moves nothing. In a low window with large text the panel stands before the list and
 * goes with the page. A keyboard changes nothing: the field would leave the cursor.
 */
const tools = useTemplateRef<HTMLElement>('tools');
const panel = useTemplateRef<HTMLElement>('panel');
const fields = useTemplateRef<HTMLElement>('fields');
const inPlace = ref(false);
const highest = ref<string>();
async function place() {
  const el = panel.value;
  if (!el || keyboardUp()) return;
  const rows = [...tools.value!.parentElement!.querySelectorAll<HTMLElement>('li, h3')];
  const room = Math.floor(roomOver(el) - Math.max(0, ...rows.map((row) => row.offsetHeight)));
  const list = fields.value;
  const hidden = list ? list.scrollHeight - list.clientHeight : 0;
  const name =
    list && target.value !== 'new' ? (list.firstElementChild as HTMLElement).offsetHeight + 8 : 0;
  const whole = Math.min(el.offsetHeight + hidden + name, window.innerHeight * 0.6);
  highest.value = `min(60dvh, ${room}px)`;
  if (inPlace.value === whole > room) return;
  const focused = el.contains(document.activeElement) ? document.activeElement : null;
  inPlace.value = whole > room;
  await nextTick();
  if (focused instanceof HTMLElement) {
    focused.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'nearest' });
  }
}
useEventListener('resize', place);
useResizeObserver([panel, () => tools.value?.parentElement], () => {
  if (selecting.value) void place();
});
defineExpose({
  selecting,
  /** The end of the list has to come out from under the panel. */
  over: computed(() => selecting.value && !inPlace.value),
  toggle,
  selected: computed(() => new Set(chosen.value.map((e) => e.id))),
});
async function submit(reverse = false) {
  if (!online.value || !revealFirst() || (!reverse && !ready.value)) return;
  const to = destination.value;
  const rows = chosen.value.filter((e) => e.categoryId !== to?.id);
  const input = reverse
    ? undo.value
    : {
        items: rows.map((e) => ({
          id: e.id,
          version: e.version!,
          ...(to?.id ? { categoryId: to.id } : {}),
        })),
        ...(to && !to.id ? { newCategory: to.name } : {}),
      };
  if (!input) return;
  const release = hold.take();
  if (!release) return;
  issue.value = '';
  try {
    const result = await move(input);
    undo.value = reverse
      ? undefined
      : {
          items: result.map((e) => ({
            id: e.id,
            version: e.version!,
            categoryId: rows.find((r) => r.id === e.id)!.categoryId,
          })),
        };
    reset();
    restoreFocus();
  } catch (e) {
    if (hold.leftWith(e)) return;
    if (reverse && e instanceof ApiError && ['record_changed', 'record_gone'].includes(e.code)) {
      undo.value = undefined;
      issue.value = 'expenses.categories.undoChanged';
      restoreFocus();
      return;
    }
    issue.value =
      e instanceof ApiError && e.code === 'record_changed'
        ? 'expenses.categories.again'
        : errorKeyFor(e, 'expenses.categories.failed');
  } finally {
    release();
  }
}
const action =
  'min-h-11 rounded-lg px-1 text-sm font-medium text-accent-foreground focus-visible:outline-2 focus-visible:outline-ring';
</script>
<template>
  <div ref="tools" class="w-full min-w-0">
    <div class="flex flex-wrap items-center justify-between gap-x-2">
      <button
        type="button"
        :class="action"
        data-testid="categories"
        :aria-expanded="manage"
        :disabled="selecting"
        @click="manage = !manage"
      >
        {{ t(manage ? 'expenses.categories.done' : 'expenses.categories.manage') }}
      </button>
      <button
        v-if="order.length > 1 && !manage"
        type="button"
        :class="action"
        data-testid="expenses-fold-all"
        @click="emit('fold')"
      >
        {{ t(collapsed ? 'expenses.categories.expand' : 'expenses.categories.all') }}
      </button>
      <button
        v-if="expenses.length && !manage"
        ref="selectButton"
        type="button"
        :class="action"
        :disabled="held"
        data-testid="expenses-select"
        @click="selecting ? reset() : revealFirst() && (selecting = true)"
      >
        {{ t(selecting ? 'expenses.form.cancel' : 'expenses.categories.choose') }}
      </button>
    </div>
    <ExpenseCategories v-if="manage" :categories="ordered" :used="used" />
    <!-- The animated tab can establish a containing block. Stay with the
         viewport, on the same private layer as sheets when the app locks. -->
    <Portal v-if="selecting || undo || refused" :disabled="inPlace">
      <div
        ref="panel"
        class="@container inset-x-[12px] bottom-[calc(70px+1.75rem+env(safe-area-inset-bottom))] mx-auto flex max-w-md flex-col rounded-xl border border-border bg-surface p-[12px] shadow-card md:bottom-4"
        :class="inPlace ? 'static mt-2' : 'fixed z-20 max-h-[60dvh] overflow-y-auto'"
        :style="{ maxHeight: inPlace ? undefined : highest }"
        data-testid="move-panel"
      >
        <form v-if="selecting" class="flex min-h-0 flex-col gap-[8px]" @submit.prevent="submit()">
          <div ref="fields" class="flex min-h-0 flex-col gap-[8px] overflow-y-auto p-[2px]">
            <SelectRow
              v-model="target"
              data-testid="move-target"
              :label="t('expenses.categories.to')"
              :options="options"
              :placeholder="t('expenses.categories.choose')"
              :disabled="held"
            />
            <InputRow
              v-if="target === 'new'"
              v-model="name"
              maxlength="60"
              :disabled="held"
              :label="t('expenses.categories.new')"
              data-testid="move-name"
            />
          </div>
          <div class="flex shrink-0 items-center gap-[4px]">
            <Button
              type="button"
              variant="ghost"
              class="min-h-[44px] @max-[16rem]:w-[44px] @max-[16rem]:px-0"
              :aria-label="t('expenses.form.cancel')"
              :disabled="held"
              @click="closePanel"
            >
              <XIcon class="@min-[16rem]:hidden" aria-hidden="true" />
              <span class="@max-[16rem]:hidden">{{ t('expenses.form.cancel') }}</span>
            </Button>
            <Button
              type="submit"
              class="h-auto min-h-[44px] min-w-0 flex-1 whitespace-normal @max-[16rem]:px-1 @max-[16rem]:py-1 @max-[16rem]:text-xs"
              data-testid="move-submit"
              :disabled="!ready"
              :pending="held"
              :pending-label="t('pending.moving')"
            >
              {{ t('expenses.categories.move', { n: chosen.length }) }}
            </Button>
          </div>
        </form>
        <div
          v-else-if="undo || refused"
          class="flex flex-wrap items-center justify-between gap-1 text-sm"
          role="status"
        >
          <span v-if="undo">{{ t('expenses.categories.moved', { n: undo.items.length }) }}</span>
          <span v-else class="flex-1 min-w-[min(100%,12rem)]">{{ t(issue) }}</span>
          <Button
            v-if="undo"
            ref="undoButton"
            type="button"
            variant="ghost"
            class="min-h-11 px-1 text-accent-foreground"
            data-testid="move-undo"
            :disabled="!online"
            :pending="held"
            :pending-label="t('pending.returning')"
            reserve
            @click="submit(true)"
          >
            {{ t('expenses.categories.undo') }}
          </Button>
          <button
            ref="doneButton"
            type="button"
            :class="action"
            :disabled="held"
            data-testid="move-done"
            @click="closePanel"
          >
            {{ t('expenses.categories.done') }}
          </button>
        </div>
        <p v-if="!refused && (issue || !online || changed)" role="status" class="text-sm">
          {{
            t(
              !online
                ? 'expenses.categories.online'
                : changed
                  ? 'expenses.categories.again'
                  : issue,
            )
          }}
        </p>
      </div>
    </Portal>
  </div>
</template>
