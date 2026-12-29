<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { ExpenseCategoryDto, ExpenseDto, MoveExpenses } from '@magermoney/contracts';
import { Button, InputRow, Portal, SelectRow, revealFirst, amountsHidden } from '@magermoney/ui';
import { useWriteHold } from '@/shared/forms';
import { useOnline } from '@/shared/api/online';
import { ApiError } from '@/shared/api/client';
import { errorKeyFor } from '@/shared/api/error-messages';
import { useMoveExpenses } from '../application/use-category-mutations';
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
const move = useMoveExpenses();
const hold = useWriteHold('expense', () => true);
const { held } = hold;
const used = computed(() => new Set(props.expenses.map((e) => e.categoryId)));
const ordered = computed(() => {
  const rank = (c: ExpenseCategoryDto) =>
    props.order.indexOf(c.id) === -1 ? Infinity : props.order.indexOf(c.id);
  return [...props.categories].sort((a, b) => rank(a) - rank(b) || a.sortOrder - b.sortOrder);
});
const options = computed(() => [
  ...ordered.value.map((c) => ({ value: c.id, label: c.name })),
  { value: 'new', label: t('expenses.categories.new') },
]);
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
    (target.value === 'new'
      ? !!name.value.trim()
      : props.categories.some((c) => c.id === target.value) &&
        chosen.value.some((e) => e.categoryId !== target.value)),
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
defineExpose({
  selecting,
  toggle,
  selected: computed(() => new Set(chosen.value.map((e) => e.id))),
});
async function submit(reverse = false) {
  if (!online.value || !revealFirst() || (!reverse && !ready.value)) return;
  const adding = target.value === 'new';
  const rows = chosen.value.filter((e) => e.categoryId !== target.value);
  const input = reverse
    ? undo.value
    : {
        items: rows.map((e) => ({
          id: e.id,
          version: e.version!,
          ...(adding ? {} : { categoryId: target.value }),
        })),
        ...(adding ? { newCategory: name.value.trim() } : {}),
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
  } catch (e) {
    if (hold.leftWith(e)) return;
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
  <div class="w-full min-w-0">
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
    <Portal v-if="selecting || undo">
      <div
        class="fixed inset-x-3 bottom-[calc(64px+2.5rem+env(safe-area-inset-bottom))] z-20 mx-auto max-h-[50dvh] max-w-md overflow-y-auto rounded-xl border border-border bg-surface p-3 shadow-card md:bottom-4"
        data-testid="move-panel"
      >
        <form v-if="selecting" class="flex flex-col gap-2" @submit.prevent="submit()">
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
          <div class="flex flex-wrap items-center gap-1">
            <Button type="button" variant="ghost" class="min-h-11" :disabled="held" @click="reset">
              {{ t('expenses.form.cancel') }}
            </Button>
            <Button
              type="submit"
              class="h-auto min-h-11 flex-1 whitespace-normal"
              data-testid="move-submit"
              :disabled="!ready"
            >
              {{ t('expenses.categories.move', { n: chosen.length }) }}
            </Button>
          </div>
        </form>
        <div
          v-else-if="undo"
          class="flex flex-wrap items-center justify-between gap-1 text-sm"
          role="status"
        >
          {{ t('expenses.categories.moved', { n: undo.items.length }) }}
          <button
            type="button"
            :class="action"
            data-testid="move-undo"
            :disabled="held || !online"
            @click="submit(true)"
          >
            {{ t('expenses.categories.undo') }}
          </button>
          <button
            type="button"
            class="min-h-11"
            :disabled="held"
            data-testid="move-done"
            @click="
              undo = undefined;
              issue = '';
            "
          >
            {{ t('expenses.categories.done') }}
          </button>
        </div>
        <p v-if="issue || !online || changed" role="status" class="text-sm">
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
