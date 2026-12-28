<script setup lang="ts">
/**
 * Where an account is held, picked from a list of 257 rather than typed as two
 * letters nobody remembers.
 *
 * It stands in the shell of every form field (`field-row/shell.ts`): the label
 * above the value, and the chevron that says this one opens. What opens is a combobox — reka-ui's, so the roles, the keyboard and
 * `aria-activedescendant` are the platform's job rather than ours.
 *
 * The words are all props. The list is the same everywhere; what it is called
 * is not, and translations live in the app rather than in the design system.
 *
 * `multiple` is for a filter rather than a form, as in `CurrencySelect`: the
 * model is a list, a tap adds or takes back without closing the list, a tick
 * marks what is in, and the chips under the row each drop one — which is also
 * why the row loses its clear button there.
 */
import { computed, ref, useId } from 'vue';
import type { HTMLAttributes } from 'vue';
import { CheckIcon, ChevronRightIcon, XIcon } from '@lucide/vue';
import { cn } from '../../lib/utils';
import {
  Combobox,
  ComboboxAnchor,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
  ComboboxViewport,
} from '../ui/combobox';
import FieldNote from '../field-row/FieldNote.vue';
import { fieldShell } from '../field-row/shell';
import FilterChipRow from '../chip/FilterChipRow.vue';
import CountryFlag from './CountryFlag.vue';
import { filterCountries, type CountryOption } from './filter';

const props = withDefaults(
  defineProps<{
    /** Every country, in the order the list should read — usually by name. */
    options: readonly CountryOption[];
    /** What the field is: «Страна». */
    label: string;
    /** Stands in for the value while there is none: «Выбрать страну». */
    placeholder?: string;
    /** What the search field says when empty: «Поиск страны». */
    searchPlaceholder?: string;
    /** What the list says when nothing matches. */
    emptyLabel?: string;
    /** The accessible name of the button that empties the field. */
    clearLabel?: string;
    /** The word for «may stay empty»: «необязательно». */
    optional?: string;
    hint?: string;
    /** What is wrong, in the screen's words. Announced, not only coloured. */
    error?: string;
    /** Without it the field cannot be emptied once it holds a country. */
    clearable?: boolean;
    disabled?: boolean;
    /** Several countries at once; the model is then a list. */
    multiple?: boolean;
    /** The accessible name of a chip's remove control, from the country's name. */
    removeLabel?: (name: string) => string;
    class?: HTMLAttributes['class'];
  }>(),
  {
    multiple: false,
    removeLabel: (name: string) => name,
    placeholder: undefined,
    searchPlaceholder: undefined,
    emptyLabel: undefined,
    clearLabel: undefined,
    optional: undefined,
    hint: undefined,
    error: undefined,
    clearable: true,
    disabled: false,
    class: '',
  },
);

/**
 * The alpha-2 code, upper case, or `null` for no country. With `multiple`, the
 * codes chosen, in the order they were picked.
 */
const model = defineModel<string | string[] | null>({ default: null });

const open = ref(false);
const query = ref('');
const uid = useId();
const labelId = `${uid}-label`;
const valueId = `${uid}-value`;
const noteId = `${uid}-note`;

const chosen = computed(() =>
  Array.isArray(model.value) ? model.value : model.value ? [model.value] : [],
);
/* In the row: the one country. A list is stated by its chips instead. */
const selected = computed(() =>
  !props.multiple && typeof model.value === 'string'
    ? props.options.find((o) => o.code === model.value)
    : undefined,
);
const chips = computed(() =>
  props.multiple
    ? chosen.value.map((code) => {
        const name = props.options.find((o) => o.code === code)?.name ?? code;
        return { id: code, label: name, removeLabel: props.removeLabel(name) };
      })
    : [],
);
const isChosen = (code: string) => props.multiple && chosen.value.includes(code);
function drop(code: string) {
  model.value = chosen.value.filter((c) => c !== code);
}
const shown = computed(() => filterCountries(props.options, query.value));

/*
 * A fresh search every time the list opens: what was typed last time is not what is
 * being looked for now, and the selected country is already on screen.
 */
function onOpen(value: boolean) {
  open.value = value;
  if (value) query.value = '';
}

function clear() {
  model.value = null;
}
</script>

<template>
  <Combobox
    v-model="model"
    :multiple="props.multiple"
    :open="open"
    :disabled="props.disabled"
    :ignore-filter="true"
    :reset-search-term-on-blur="false"
    @update:open="onOpen"
  >
    <ComboboxAnchor
      data-slot="form-field-row"
      data-field-shell
      :class="fieldShell(props, ['relative', props.class])"
    >
      <!-- The trigger lies over the whole field, so its padding and chevron open the list too. -->
      <ComboboxTrigger
        data-testid="country-trigger"
        :aria-label="undefined"
        :aria-labelledby="`${labelId} ${valueId}`"
        :aria-invalid="props.error ? 'true' : undefined"
        :aria-describedby="props.error || props.hint ? noteId : undefined"
        class="flex min-w-0 flex-1 items-center gap-3 text-left outline-none after:absolute after:inset-0"
      >
        <CountryFlag v-if="selected" :code="selected.code" :size="24" />
        <span class="flex min-w-0 flex-1 flex-col gap-0.5">
          <span :id="labelId" data-slot="field-row-label" class="text-muted-foreground text-xs"
            >{{ props.label
            }}<template v-if="props.optional">, {{ props.optional }}</template></span
          >
          <span
            :id="valueId"
            data-testid="country-value"
            :class="
              cn('truncate text-base font-medium', !selected && 'text-muted-foreground font-normal')
            "
            >{{ selected?.name ?? props.placeholder }}</span
          >
          <FieldNote :id="noteId" :error="props.error" :hint="props.hint" />
        </span>
      </ComboboxTrigger>

      <!-- Clearing is its own control, so it cannot be hit while reaching for the list. -->
      <button
        v-if="props.clearable && selected && !props.disabled"
        type="button"
        data-testid="country-clear"
        :aria-label="props.clearLabel"
        class="text-muted-foreground hover:text-ink outline-ring relative z-10 grid size-8 shrink-0 place-items-center rounded-full outline-offset-2 focus-visible:outline-2 pointer-coarse:size-11"
        @click="clear"
      >
        <XIcon class="size-4" />
      </button>
      <ChevronRightIcon
        v-else
        data-slot="row-chevron"
        aria-hidden="true"
        class="text-muted-foreground pointer-events-none size-5 shrink-0"
      />
    </ComboboxAnchor>

    <FilterChipRow
      v-if="props.multiple"
      :chips="chips"
      :aria-label="props.label"
      class="mt-3"
      @remove="drop"
    />

    <ComboboxList align="start">
      <!--
        `display-value` has to be pinned to the query. Left to itself the
        combobox writes the chosen country's code into the search field when the
        list opens, which this component then reads as a search for that code —
        so editing an account showed a list of exactly the country it already
        had.
      -->
      <ComboboxInput
        v-model="query"
        :display-value="() => query"
        :placeholder="props.searchPlaceholder"
      />
      <ComboboxEmpty>{{ props.emptyLabel }}</ComboboxEmpty>
      <ComboboxViewport>
        <ComboboxItem
          v-for="country in shown"
          :key="country.code"
          :value="country.code"
          :data-testid="`country-option-${country.code}`"
          class="gap-3 px-2 py-2 pointer-coarse:min-h-11"
        >
          <CountryFlag :code="country.code" :size="20" />
          <span class="min-w-0 flex-1 truncate">{{ country.name }}</span>
          <CheckIcon
            v-if="isChosen(country.code)"
            data-slot="country-check"
            aria-hidden="true"
            class="text-primary size-4 shrink-0"
          />
          <span class="text-muted-foreground font-mono text-xs tracking-[0.08em]">{{
            country.code
          }}</span>
        </ComboboxItem>
      </ComboboxViewport>
    </ComboboxList>
  </Combobox>
</template>
