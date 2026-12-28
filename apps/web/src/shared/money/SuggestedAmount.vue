<script setup lang="ts">
/**
 * An amount the app can work out for a field: what it is, where it came from, and
 * for a rate the day it is of. It never gets into the field by itself. The whole
 * line is the button, there while the field is empty; once pressed it says so and
 * stays where it was, with the focus on it. Over something the person has typed it
 * is only text to compare with, and nothing presses it into their amount.
 *
 * While amounts are hidden it is not there at all.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { CheckIcon, TriangleAlertIcon } from '@lucide/vue';
import { amountsHidden, Button } from '@magermoney/ui';
import { holds } from './use-taken';

const props = defineProps<{
  /** Where it came from: «По курсу на 28 декабря». */
  source: string;
  /** What goes into the field, the exact decimal string. */
  value: string;
  /** The same as it is read, from `shared/money`. */
  text: string;
  /** What the field holds now. */
  field: string;
  /** Worked out by a rate, so not to the cent. */
  approximate?: boolean;
  /** By a rate too old to pass for today's; `source` says so in words. */
  stale?: boolean;
  /** Only to compare with: a saved record is being changed, or what is typed is not read yet. */
  readOnly?: boolean;
}>();
const emit = defineEmits<{ take: [value: string] }>();

const { t } = useI18n();
const taken = computed(() => holds(props.field, props.value));
const pressable = computed(() => !props.readOnly && (props.field === '' || taken.value));
function press() {
  if (!taken.value) emit('take', props.value);
}
</script>

<template>
  <div v-if="!amountsHidden()" data-slot="suggested-amount" :data-stale="stale || undefined">
    <component
      :is="pressable ? Button : 'p'"
      v-bind="pressable ? { type: 'button', variant: 'outline' } : {}"
      class="flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 text-start text-sm font-normal whitespace-normal"
      :class="pressable ? 'h-auto min-h-11 px-3 py-2' : 'px-3'"
      @click="pressable && press()"
    >
      <span class="flex min-w-0 grow basis-32 flex-col">
        <!-- On the button's own grey, lighter still under a pointer, the muted ink of a dark theme is too faint. -->
        <span
          class="flex items-center gap-1.5 text-xs"
          :class="pressable ? 'text-ink' : 'text-muted-foreground'"
        >
          <TriangleAlertIcon v-if="stale" aria-hidden="true" class="text-warning size-4 shrink-0" />
          <span>{{ source }}<span class="sr-only">: </span></span>
        </span>
        <span class="text-ink tabular break-words">{{ approximate ? `≈ ${text}` : text }}</span>
      </span>
      <span v-if="pressable" class="text-ink flex items-center gap-1.5 font-medium">
        <span class="sr-only">. </span>
        <CheckIcon v-if="taken" aria-hidden="true" class="size-4 shrink-0" />
        {{ t(taken ? 'suggest.taken' : 'suggest.take') }}
      </span>
    </component>
    <span role="status" class="sr-only">{{ pressable && taken ? t('suggest.taken') : '' }}</span>
  </div>
</template>
