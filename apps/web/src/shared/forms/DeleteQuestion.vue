<script setup lang="ts" generic="T extends object">
/**
 * «Delete it?», with what goes: the amount, the account, the date. The same question is
 * asked again when somebody has changed the record before the answer came: nothing was
 * deleted, and it shows the record as it is now, with what it was beside it (ADR 0031).
 *
 * It opens only with amounts shown (`useDeleteQuestion`), and masks them like any other
 * if they are hidden while it stands; the answer then asks to show them first.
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
import { useAskedFrom } from '@/shared/layout/asked-from';
import AmountText from '@/shared/money/AmountText.vue';
import { recordRows, type Say } from './changed-fields';
import type { DeleteQuestion } from './use-delete-question';

const props = defineProps<{
  question: DeleteQuestion<T>;
  title: string;
  body: string;
  confirm: string;
  cancel: string;
  /** The fields the record is known by, in the order they are named. */
  names: readonly string[];
  say?: Say | undefined;
  /** What a field is called here, where it has another name than in a form. */
  labels?: Readonly<Record<string, string>>;
  destructive?: boolean;
  /** A deletion is under way already. */
  busy?: boolean;
  testid: string;
}>();
const emit = defineEmits<{ confirm: [record: T] }>();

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

const { remember, goBack } = useAskedFrom();
watch(open, (now) => now && remember(), { flush: 'sync' });
function closed(event: Event) {
  event.preventDefault();
  goBack();
}
function answer() {
  const record = props.question.about.value;
  const shown = revealFirst();
  props.question.close();
  if (record && shown) emit('confirm', record);
}
</script>

<template>
  <AlertDialog :open="open" @update:open="(now) => now || props.question.close()">
    <AlertDialogContent :data-testid="`${props.testid}-question`" @close-auto-focus="closed">
      <AlertDialogHeader>
        <AlertDialogTitle>{{ props.title }}</AlertDialogTitle>
        <!-- What goes is read out with the question. -->
        <AlertDialogDescription as="div" class="flex w-full flex-col gap-3">
          <p v-if="props.question.changed.value" data-testid="delete-changed">
            {{ t('form.changed.beforeDelete') }}
          </p>
          <dl
            v-if="rows.length > 0"
            class="text-ink grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-left text-sm"
            data-testid="delete-record"
          >
            <template v-for="row in rows" :key="row.label">
              <dt class="text-muted-foreground">
                {{ row.label }}
              </dt>
              <dd class="tabular min-w-0 text-right break-words">
                <AmountText v-if="row.now.code" :text="row.now.text" :code="row.now.code" />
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
            </template>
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
