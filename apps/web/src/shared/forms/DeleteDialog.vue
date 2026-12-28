<script setup lang="ts" generic="T extends object">
/**
 * The question itself, with the record that is to go. It is a file of its own, fetched
 * beside the button that asks (`DeleteQuestion`), so that a start does not pay for it.
 */
import { computed, watch } from 'vue';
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
  revealFirst,
} from '@magermoney/ui';
import type { DateLocale } from '@/shared/dates/format';
import AmountText from '@/shared/money/AmountText.vue';
import { recordRows } from './changed-fields';
import type { DeleteQuestion, DeleteWords } from './use-delete-question';

const props = defineProps<{ question: DeleteQuestion<T> } & DeleteWords>();
const emit = defineEmits<{ confirm: [record: T]; closed: [event: Event] }>();

const { t, locale } = useI18n();
const open = computed(() => props.question.open.value);
const rows = computed(() => {
  const record = props.question.about.value;
  if (!record) return [];
  return recordRows(record, props.names, props.question.changed.value, {
    t,
    locale: locale.value as DateLocale,
    say: props.say,
    labels: props.labels,
  });
});

let answered = false;
watch(open, (now) => now && (answered = false));
function answer() {
  /* A second tap, while it is on its way out. */
  if (answered) return;
  answered = true;
  const record = props.question.about.value;
  const shown = revealFirst();
  props.question.close();
  if (record && shown) emit('confirm', record);
}
</script>

<template>
  <AlertDialog :open="open" @update:open="(now) => now || props.question.close()">
    <AlertDialogContent
      :data-testid="`${props.testid}-question`"
      @close-auto-focus="emit('closed', $event)"
    >
      <AlertDialogHeader>
        <AlertDialogTitle>{{ props.title }}</AlertDialogTitle>
        <!-- What goes is read out with the question. -->
        <AlertDialogDescription as="div" class="flex w-full flex-col gap-3">
          <p v-if="props.question.changed.value" data-testid="delete-changed">
            {{ t('form.changed.beforeDelete') }}
          </p>
          <!-- A value that has no room beside its name takes a line of its own: a large text on a small phone. -->
          <dl
            v-if="rows.length > 0"
            class="text-ink flex flex-col gap-1 text-left text-sm"
            data-testid="delete-record"
          >
            <div
              v-for="row in rows"
              :key="row.label"
              class="flex flex-wrap items-baseline justify-between gap-x-3"
            >
              <dt class="text-muted-foreground max-w-full wrap-anywhere">
                {{ row.label }}
              </dt>
              <dd class="tabular ms-auto max-w-full text-right wrap-anywhere">
                <AmountText
                  v-if="row.now.code"
                  :text="row.now.text"
                  :code="row.now.code"
                  :flow="row.now.flow"
                />
                <template v-else>
                  {{ row.now.text }}
                </template>
                <span v-if="row.was" class="text-muted-foreground block" data-testid="delete-was">
                  {{ t('form.changed.was') }}
                  <AmountText v-if="row.was.code" :text="row.was.text" :code="row.was.code" />
                  <template v-else>
                    {{ row.was.text }}
                  </template>
                </span>
              </dd>
            </div>
          </dl>
          <p>{{ props.body }}</p>
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel :data-testid="`${props.testid}-cancel`">
          {{ props.cancel }}
        </AlertDialogCancel>
        <AlertDialogAction
          :variant="props.destructive ? 'destructive' : 'default'"
          :disabled="props.busy"
          :data-testid="`${props.testid}-confirm`"
          @click.prevent="answer"
        >
          {{ props.confirm }}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
