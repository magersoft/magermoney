<script setup lang="ts">
/**
 * A rate typed as a percentage and emitted as a fraction ("15" → "0.15").
 * Invalid text stays in the field, marked invalid, and the last good value
 * stays emitted — the same contract as `MoneyInput`, `invalid-change` included.
 *
 * What a field hands its control (an id, the description) goes to the input, not
 * to the span that holds the sign beside it.
 */
import { computed, ref, useTemplateRef, watch } from 'vue';
import { cn } from '../../lib/utils';
import { FIELD_CONTROL } from '../field-row/shell';
import HiddenField from '../hidden-field/HiddenField.vue';
import { useHiddenField } from '../hidden-field/use-hidden-field';
import { fractionToPercent, percentToFraction } from './percent';

defineOptions({ inheritAttrs: false });

const props = withDefaults(
  defineProps<{
    modelValue: string;
    locale: 'ru' | 'en';
    /** No edge and no height of its own: it stands inside a field that has both. */
    bare?: boolean;
    allowWhole?: boolean;
    class?: string;
  }>(),
  { bare: false, class: '' },
);
const emit = defineEmits<{
  'update:modelValue': [fraction: string];
  'invalid-change': [invalid: boolean];
}>();

const show = (fraction: string) =>
  props.allowWhole && fraction === '1'
    ? '100'
    : props.locale === 'ru'
      ? fractionToPercent(fraction).replace('.', ',')
      : fractionToPercent(fraction);

const text = ref(show(props.modelValue));
const invalid = ref(false);
watch(invalid, (value) => emit('invalid-change', value), { immediate: true });

watch(
  () => props.modelValue,
  (v) => {
    if (percentToFraction(text.value, props.allowWhole) !== v) {
      text.value = show(v);
      invalid.value = false;
    }
  },
);

function onInput(e: Event) {
  const raw = (e.target as HTMLInputElement).value;
  text.value = raw;
  const parsed = percentToFraction(raw, props.allowWhole);
  invalid.value = parsed === null;
  if (parsed !== null) emit('update:modelValue', parsed);
}

function onBlur() {
  if (!invalid.value) text.value = show(props.modelValue);
}

const { hidden, focus } = useHiddenField(useTemplateRef<HTMLElement>('field'));
const look = computed(() =>
  props.bare
    ? cn(FIELD_CONTROL, 'pr-6 font-mono tabular-nums')
    : 'h-11 w-full rounded-lg border border-border bg-background pl-3 pr-8 font-mono text-base tabular-nums outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20',
);
</script>

<template>
  <span :class="cn('relative block', props.class)">
    <HiddenField
      v-if="hidden"
      v-bind="$attrs"
      ref="field"
      :class="cn(look, props.bare ? 'pr-0' : 'pr-3')"
      :on-revealed="focus"
    />
    <input
      v-else
      ref="field"
      v-bind="$attrs"
      :value="text"
      type="text"
      inputmode="decimal"
      autocomplete="off"
      :aria-invalid="invalid || $attrs['aria-invalid'] ? 'true' : undefined"
      data-slot="percent-input"
      :class="look"
      @input="onInput"
      @blur="onBlur"
    />
    <span
      v-if="!hidden"
      :class="
        cn(
          'pointer-events-none absolute inset-y-0 right-3 flex items-center font-mono text-sm text-muted-foreground',
          props.bare && 'right-0 text-base',
        )
      "
      aria-hidden="true"
      >%</span
    >
  </span>
</template>
