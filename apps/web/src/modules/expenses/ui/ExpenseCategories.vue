<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { ChevronUpIcon, ChevronDownIcon, PencilIcon } from '@lucide/vue';
import type { ExpenseCategoryDto } from '@magermoney/contracts';
import { Button, InputRow, SelectRow, revealFirst, focusField } from '@magermoney/ui';
import { RecordChangedError } from '@/shared/api/edits';
import { ChangedElsewhere, DeleteQuestion, useDeleteQuestion, useWriteHold } from '@/shared/forms';
import { deleteErrorKeyFor, errorKeyFor } from '@/shared/api/error-messages';
import { useOnline } from '@/shared/api/online';
import { useCategoryChoices } from './category-choices';
import { PartialOrderError, useCategoryMutations } from '../application/use-category-mutations';
import { FIRST_CATEGORY_ORDER, MANUAL_CATEGORY_ORDER } from '@magermoney/contracts';

const props = defineProps<{ categories: ExpenseCategoryDto[]; used: Set<string> }>();
const { t } = useI18n();
const online = useOnline();
const { create, edit, remove } = useCategoryMutations();
const question = useDeleteQuestion<ExpenseCategoryDto>();
const hold = useWriteHold('record', () => true);
const { held } = hold;
const name = ref(''),
  icon = ref('');
const editing = shallowRef<ExpenseCategoryDto>();
const draft = shallowRef<ExpenseCategoryDto[]>();
const rows = computed(() => draft.value ?? props.categories);
const issue = ref('');
const conflict = shallowRef<RecordChangedError>();
function settle(changed: RecordChangedError, mine: boolean) {
  const seen = changed.now as ExpenseCategoryDto | null;
  if (!seen) return;
  const input = mine ? { ...changed.rest, ...changed.mine } : changed.rest;
  conflict.value = undefined;
  if (Object.keys(input).length) void run('save', () => edit([{ seen, input }]));
  else fill();
}

const icons = computed(() =>
  [
    { value: '', label: t('expenses.categories.none') },
    ...new Set([
      '🏠',
      '🔁',
      '🛡️',
      '🎧',
      '🚗',
      '📚',
      '💡',
      '🌿',
      ...(icon.value ? [icon.value] : []),
    ]),
  ].map((v) => (typeof v === 'string' ? { value: v, label: v } : v)),
);
const { suggestions } = useCategoryChoices(() => props.categories);
const manager = useTemplateRef<HTMLElement>('manager');
function focusWithin(selector: string) {
  void nextTick(() => {
    const el = manager.value?.querySelector<HTMLElement>(selector);
    if (!el?.isConnected) return;
    focusField(el);
    el.scrollIntoView({ block: 'center' });
  });
}
function fill(row?: ExpenseCategoryDto) {
  const prior = editing.value;
  editing.value = row;
  name.value = row?.name ?? '';
  icon.value = row?.icon ?? '';
  issue.value = '';
  if (row) focusWithin('input');
  else if (prior) focusWithin('[data-testid="category-edit-' + prior.id + '"]');
}
/** The press that is being answered; everything else is held meanwhile. */
type Press = 'save' | 'delete' | 'order';
const pressed = ref<Press>();
async function run(press: Press, action: () => Promise<unknown>) {
  const deleting = press === 'delete';
  if (!online.value || !revealFirst()) return;
  conflict.value = undefined;
  const release = hold.take();
  if (!release) return;
  issue.value = '';
  pressed.value = press;
  try {
    const result = await action();
    fill();
    draft.value = undefined;
    if (result && typeof result === 'object' && 'id' in result)
      focusWithin('[data-testid="category-edit-' + result.id + '"]');
  } catch (error) {
    if (deleting && question.askAgain(error)) return;
    if (hold.leftWith(error)) return;
    if (error instanceof PartialOrderError) {
      issue.value = 'expenses.categories.partial';
      return;
    }
    if (error instanceof RecordChangedError && editing.value && !deleting) {
      conflict.value = error;
      return;
    }
    issue.value = (deleting ? deleteErrorKeyFor : errorKeyFor)(error, 'expenses.categories.failed');
  } finally {
    pressed.value = undefined;
    release();
  }
}
function save() {
  const seen = editing.value;
  const values = { name: name.value.trim(), icon: icon.value || null };
  if (!values.name) return;
  if (!seen) {
    void run('save', () => create(values));
    return;
  }
  const input = {
    ...(values.name !== seen.name ? { name: values.name } : {}),
    ...(values.icon !== seen.icon ? { icon: values.icon } : {}),
  };
  if (Object.keys(input).length) void run('save', () => edit([{ seen, input }]));
  else fill();
}
function swap(index: number, by: number) {
  const next = [...rows.value];
  next.splice(index + by, 0, ...next.splice(index, 1));
  draft.value = next;
}
function order(auto: boolean) {
  const changes = rows.value
    .map((seen, i) => ({ seen, input: { sortOrder: auto ? i : MANUAL_CATEGORY_ORDER + i } }))
    .filter((c) => c.input.sortOrder !== c.seen.sortOrder);
  void run('order', () => edit(changes));
}
</script>
<template>
  <section
    ref="manager"
    class="grid w-full min-w-0 scroll-mt-24 grid-cols-[minmax(0,1fr)] gap-3 rounded-xl bg-surface p-3 shadow-card"
    data-testid="category-manager"
  >
    <fieldset class="flex min-w-0 flex-col gap-2" :disabled="!online">
      <form v-if="!draft" class="flex min-w-0 flex-col gap-2" @submit.prevent="save">
        <InputRow
          v-model="name"
          required
          :label="t('expenses.form.category')"
          maxlength="60"
          :disabled="held"
          data-testid="category-name"
        />
        <SelectRow
          v-model="icon"
          :options="icons"
          :label="t('expenses.categories.icon')"
          :disabled="held"
          data-testid="category-icon"
        />
        <Button
          class="min-h-11 h-auto whitespace-normal"
          type="submit"
          :disabled="held || !name.trim()"
          :pending="pressed === 'save'"
          :pending-label="t(editing ? 'pending.saving' : 'pending.creating')"
          data-testid="category-save"
        >
          {{ t(editing ? 'expenses.form.save' : 'expenses.categories.create') }}
        </Button>
        <template v-if="editing">
          <Button type="button" variant="outline" class="min-h-11" :disabled="held" @click="fill()">
            {{ t('expenses.form.cancel') }}
          </Button>
          <Button
            v-if="!used.has(editing.id)"
            type="button"
            variant="ghost"
            class="min-h-11 h-auto whitespace-normal"
            :disabled="held"
            :pending="pressed === 'delete'"
            :pending-label="t('pending.deleting')"
            data-testid="category-delete"
            @click="question.ask(editing)"
          >
            {{ t('expenses.categories.delete') }}
          </Button>
          <p v-else class="text-sm text-muted-foreground">
            {{ t('expenses.categories.inUse') }}
          </p>
        </template>
        <div v-else-if="suggestions.length" class="mt-1">
          <p class="text-xs text-muted-foreground">
            {{ t('expenses.categories.suggest') }}
          </p>
          <button
            v-for="s in suggestions"
            :key="s.name"
            type="button"
            class="me-3 min-h-11 text-sm text-accent-foreground"
            :disabled="held"
            @click="
              name = s.name;
              icon = s.icon;
            "
          >
            {{ s.name }}
          </button>
        </div>
      </form>
      <p v-if="issue || !online" role="status" class="text-sm">
        {{ t(!online ? 'expenses.categories.online' : issue) }}
      </p>
      <template v-if="!editing">
        <div v-if="draft" class="flex flex-wrap gap-1">
          <Button
            class="h-auto min-h-11 whitespace-normal"
            :pending="held"
            :pending-label="t('pending.saving')"
            data-testid="category-order"
            @click="order(false)"
          >
            {{ t('expenses.categories.order') }}
          </Button>
          <Button
            variant="ghost"
            :disabled="held"
            @click="
              draft = undefined;
              issue = '';
            "
          >
            {{ t('expenses.form.cancel') }}
          </Button>
        </div>
        <Button
          v-else-if="rows.some((c) => c.sortOrder >= FIRST_CATEGORY_ORDER)"
          variant="outline"
          class="min-h-11"
          :disabled="held"
          :pending="pressed === 'order'"
          :pending-label="t('pending.saving')"
          @click="order(true)"
        >
          {{ t('expenses.categories.auto') }}
        </Button>
        <div
          v-for="(row, i) in rows"
          :key="row.id"
          class="flex items-center border-t border-border"
        >
          <button
            type="button"
            class="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-start text-sm wrap-anywhere"
            :aria-label="t('expenses.categories.edit', { name: row.name })"
            :disabled="held || !!draft"
            :data-testid="'category-edit-' + row.id"
            @click="fill(row)"
          >
            <PencilIcon aria-hidden="true" class="size-4 shrink-0 text-accent-foreground" />
            <span>{{ row.icon }} {{ row.name }}</span>
          </button>
          <button
            v-for="by in [-1, 1]"
            :key="by"
            type="button"
            class="grid size-11 shrink-0 place-items-center rounded-lg disabled:opacity-30"
            :disabled="held || !rows[i + by]"
            :aria-label="
              t(by === 1 ? 'expenses.categories.down' : 'expenses.categories.up') + ' ' + row.name
            "
            @click="swap(i, by)"
          >
            <component :is="by === 1 ? ChevronDownIcon : ChevronUpIcon" class="size-4" />
          </button>
        </div>
      </template>
    </fieldset>
    <ChangedElsewhere
      v-if="conflict"
      :failure="conflict"
      @mine="settle($event, true)"
      @theirs="settle($event, false)"
    />
    <DeleteQuestion
      v-if="question.open.value"
      :question="question"
      :title="t('expenses.categories.ask')"
      :body="t('expenses.categories.empty')"
      :confirm="t('expenses.form.delete')"
      :cancel="t('expenses.form.cancel')"
      :names="['name']"
      testid="category-delete"
      @confirm="run('delete', () => remove($event))"
    />
  </section>
</template>
