<script setup lang="ts">
/**
 * Which currency an amount is in, picked by typing rather than by recognising
 * a three-letter code in a native select.
 *
 * Three shapes, one popup. `row` is a form field in the shared shell
 * (`field-row/shell.ts`) for a screen where the currency is its own question.
 * `pair` is the same field standing beside an amount in a `FieldPair`: there is
 * room for the code and not for the name. `compact` is the narrow trigger that
 * stands beside an amount: a mark and a code, sized to stay subordinate to the
 * number it qualifies, because the number is what is being entered and the
 * currency is usually already right.
 *
 * The popup is reka-ui's combobox, so roles, the keyboard and
 * `aria-activedescendant` are the platform's job. Fiat and crypto are named
 * groups inside one search rather than two tabs: a tab makes you pick a section
 * before you know which one holds what you want, and someone typing USDT would
 * have to notice they were on the wrong one and type it again. The headings
 * stick, so a long list never leaves you wondering which half you are in.
 *
 * Every word is a prop. The list is the same everywhere; what it is called is
 * not, and translations live in the app rather than in the design system.
 *
 * `multiple` is for a filter rather than a form: the model is a list, a tap
 * adds or takes back without closing the list, a tick marks what is in, and
 * the choice is stated under the row as chips that each drop one. Only the row
 * does it — the compact trigger stands beside one amount, in one currency.
 */
import { computed, ref, useId } from 'vue';
import type { HTMLAttributes } from 'vue';
import { CheckIcon, ChevronRightIcon, ChevronsUpDownIcon } from '@lucide/vue';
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
import CurrencyIcon from '../currency-icon/CurrencyIcon.vue';
import PendingLine from '../pending/PendingLine.vue';
import FilterChipRow from '../chip/FilterChipRow.vue';
import { groupCurrencies, type CurrencyOption } from './filter';

const props = withDefaults(
  defineProps<{
    /** Every currency to offer, in the order the list should read. */
    options: readonly CurrencyOption[];
    /**
     * `row` for a form field, `pair` for the one beside an amount field,
     * `compact` for the trigger beside the large amount of a sheet.
     */
    variant?: 'row' | 'pair' | 'compact';
    /** What the field is: «Валюта». Read by the screen reader in both variants. */
    label: string;
    /** What was picked is being written, and why: «Adding…». Held meanwhile, with a ring for the chevron. */
    pending?: boolean;
    pendingLabel?: string | undefined;
    /** Stands in for the value while there is none: «Выбрать валюту». */
    placeholder?: string;
    /** What the search field says when empty: «Поиск валюты». */
    searchPlaceholder?: string;
    /** What the list says when nothing matches. */
    emptyLabel?: string;
    /** The heading over the fiat block. */
    fiatLabel?: string;
    /** The heading over the crypto block. */
    cryptoLabel?: string;
    /** The heading over the shortcut block at the top. */
    frequentLabel?: string;
    /**
     * Codes to offer first — the currencies of this person's accounts, or the
     * ones the header switches between. They are lifted out of the blocks
     * below rather than repeated, so nothing appears twice in one list.
     */
    frequent?: readonly string[];
    /**
     * Codes that cannot be chosen — already added, already in use. They stay in
     * the list rather than disappearing from it: a currency that is simply
     * absent reads as one the app does not have, and the person searches for it
     * again.
     */
    disabledCodes?: readonly string[];
    /** What the mark beside a disabled row says: «уже добавлена». */
    disabledLabel?: string;
    /** What is wrong, in the screen's words. Announced, not only coloured. */
    error?: string;
    /** A quiet line under the value: why the field is locked, what it affects. */
    hint?: string;
    disabled?: boolean;
    /** Several codes at once; the model is then a list. Row variant only. */
    multiple?: boolean;
    /** The accessible name of a chip's remove control, from the currency's name. */
    removeLabel?: (name: string) => string;
    class?: HTMLAttributes['class'];
  }>(),
  {
    variant: 'row',
    multiple: false,
    removeLabel: (name: string) => name,
    placeholder: undefined,
    searchPlaceholder: undefined,
    emptyLabel: undefined,
    fiatLabel: undefined,
    cryptoLabel: undefined,
    frequentLabel: undefined,
    frequent: () => [],
    disabledCodes: () => [],
    disabledLabel: undefined,
    error: undefined,
    hint: undefined,
    disabled: false,
    class: '',
  },
);

/**
 * The currency code, upper case. Never null: an amount is always in something.
 * With `multiple`, the codes chosen, in the order they were picked.
 */
const model = defineModel<string | string[]>({ required: true });
/**
 * A person took this currency from the list, even if it was the chosen one
 * already: the model says nothing then, and a form whose currency still follows
 * a default has to stop following it.
 */
const emit = defineEmits<{ pick: [code: string] }>();

const open = ref(false);
const query = ref('');
const uid = useId();
const labelId = `${uid}-label`;
const valueId = `${uid}-value`;
const noteId = `${uid}-note`;
const compact = computed(() => props.variant === 'compact');
const headingId = `${uid}-group`;

const chosen = computed(() => (Array.isArray(model.value) ? model.value : [model.value]));
/* In the trigger: the one currency. A list is stated by its chips instead. */
const selected = computed(() =>
  props.multiple ? undefined : props.options.find((o) => o.code === model.value),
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

const groups = computed(() => groupCurrencies(props.options, query.value, props.frequent));

const unavailable = computed(() => new Set(props.disabledCodes));

const headings = computed<Record<string, string | undefined>>(() => ({
  frequent: props.frequentLabel,
  fiat: props.fiatLabel,
  crypto: props.cryptoLabel,
}));

/*
 * A fresh search every time the list opens: what was typed last time is not
 * what is being looked for now, and the chosen currency is already on screen.
 */
function onOpen(value: boolean) {
  open.value = value;
  if (value) query.value = '';
}
</script>

<template>
  <Combobox
    v-model="model"
    :multiple="props.multiple"
    :open="open"
    :disabled="props.disabled || props.pending"
    :ignore-filter="true"
    :reset-search-term-on-blur="false"
    @update:open="onOpen"
  >
    <ComboboxAnchor
      :data-slot="compact ? 'currency-compact' : 'form-field-row'"
      :data-field-shell="compact ? undefined : ''"
      :class="
        compact
          ? cn(
              'bg-surface-sunken text-ink focus-within:outline-ring flex min-h-11 shrink-0 items-center rounded-lg px-2 outline-offset-[-2px] focus-within:outline-2',
              props.disabled && 'pointer-events-none opacity-50',
              props.error && 'ring-destructive ring-1',
              props.class,
            )
          : fieldShell(props, ['relative', props.variant === 'pair' && 'h-full', props.class])
      "
    >
      <!-- The trigger lies over the whole field, so its padding and chevron open the list too. -->
      <ComboboxTrigger
        data-testid="currency-trigger"
        :aria-label="compact ? props.label : undefined"
        :aria-labelledby="compact ? undefined : `${labelId} ${valueId}`"
        :aria-invalid="props.error ? 'true' : undefined"
        :aria-describedby="!compact && (props.error || props.hint) ? noteId : undefined"
        :class="
          cn(
            'flex min-w-0 items-center text-left',
            compact ? 'gap-1.5' : 'flex-1 gap-3 outline-none after:absolute after:inset-0',
            /* Beside an amount whose label wraps or whose error shows, the labels stay level. */
            props.variant === 'pair' && 'self-start',
          )
        "
      >
        <CurrencyIcon
          v-if="selected && props.variant !== 'pair'"
          :code="selected.code"
          :kind="selected.kind"
          :size="compact ? 18 : 24"
        />

        <!-- Compact: the code is the whole label, so it is set in the same mono
             face the amount's digits use and kept out of the number's way. -->
        <span
          v-if="compact"
          data-testid="currency-value"
          :class="
            model
              ? 'font-mono text-sm font-medium tracking-[0.06em] uppercase'
              : 'text-muted-foreground text-sm'
          "
          >{{ model || props.placeholder }}</span
        >

        <span v-else class="flex min-w-0 flex-1 flex-col gap-0.5">
          <span :id="labelId" data-slot="field-row-label" class="text-muted-foreground text-xs">{{
            props.label
          }}</span>
          <span class="flex min-w-0 items-center gap-1.5">
            <CurrencyIcon
              v-if="selected && props.variant === 'pair'"
              :code="selected.code"
              :kind="selected.kind"
              :size="18"
            />
            <span
              :id="valueId"
              data-testid="currency-value"
              :class="
                cn(
                  'truncate text-base font-medium',
                  props.variant === 'pair' && 'font-mono',
                  !selected && 'text-muted-foreground font-normal',
                )
              "
              >{{
                (props.variant === 'pair' ? selected?.code : selected?.name) ?? props.placeholder
              }}</span
            >
          </span>
          <FieldNote :id="noteId" :error="props.error" :hint="props.hint" />
        </span>

        <ChevronsUpDownIcon
          v-if="compact"
          aria-hidden="true"
          class="text-muted-foreground size-3.5 shrink-0"
        />
      </ComboboxTrigger>

      <ChevronRightIcon
        v-if="!compact && !props.disabled && !props.pending"
        data-slot="row-chevron"
        aria-hidden="true"
        class="text-muted-foreground pointer-events-none size-5 shrink-0"
      />
      <span v-if="props.pending" class="grid size-5 shrink-0 place-items-center">
        <PendingLine
          :pending="props.pending"
          :label="props.pendingLabel ?? ''"
          class="text-base [&>span]:sr-only"
        />
      </span>
    </ComboboxAnchor>

    <FilterChipRow
      v-if="props.multiple"
      :chips="chips"
      :aria-label="props.label"
      class="mt-3"
      @remove="drop"
    />

    <!--
      The row fills the screen's width, so its list hangs from the left edge it
      already has. A trigger beside an amount does not: it stands at the right, and a list started from its left is wider than what is left of the
      screen — the browser then shoves it against the edge, with none of the
      margin every other surface keeps. Hung from the right instead, it lines up
      with the trigger and lands inside the page's own gutter.
    -->
    <ComboboxList
      :align="props.variant === 'row' ? 'start' : 'end'"
      :class="props.variant === 'row' ? undefined : 'w-72 max-w-[calc(100vw-2rem)]'"
    >
      <!--
        `display-value` has to be pinned to the query. Left to itself the
        combobox writes the selected code into the search field when the list
        opens, which this component then reads as a search for that code — so
        the list opened showing one currency, the one you already had.
      -->
      <ComboboxInput
        v-model="query"
        :display-value="() => query"
        :placeholder="props.searchPlaceholder"
      />
      <ComboboxEmpty>{{ props.emptyLabel }}</ComboboxEmpty>
      <ComboboxViewport>
        <!--
          A plain `role="group"` rather than the combobox's own: that one hides
          itself when its items do not match the library's internal filter,
          which this component has switched off in favour of its own ranking,
          so every group but the first disappeared.
        -->
        <div
          v-for="group in groups"
          :key="group.id"
          role="group"
          :aria-labelledby="`${headingId}-${group.id}`"
          data-slot="combobox-group"
          :data-testid="`currency-group-${group.id}`"
        >
          <!-- Sticky rather than scrolled away: two hundred currencies is long
               enough to lose track of which half you are reading. -->
          <div
            :id="`${headingId}-${group.id}`"
            class="bg-popover text-muted-foreground sticky top-0 z-10 px-2 py-1.5 text-xs font-medium"
          >
            {{ headings[group.id] }}
          </div>
          <ComboboxItem
            v-for="currency in group.options"
            :key="`${group.id}-${currency.code}`"
            :value="currency.code"
            :disabled="unavailable.has(currency.code)"
            :data-testid="`currency-option-${currency.code}`"
            class="gap-3 px-2 py-2 pointer-coarse:min-h-11"
            @select="emit('pick', currency.code)"
          >
            <CurrencyIcon :code="currency.code" :kind="currency.kind" :size="20" />
            <span class="min-w-0 flex-1 truncate">{{ currency.name }}</span>
            <CheckIcon
              v-if="isChosen(currency.code)"
              data-slot="currency-check"
              aria-hidden="true"
              class="text-primary size-4 shrink-0"
            />
            <span
              v-if="unavailable.has(currency.code) && props.disabledLabel"
              class="text-muted-foreground shrink-0 text-xs"
              >{{ props.disabledLabel }}</span
            >
            <span v-else-if="currency.symbol" class="text-muted-foreground shrink-0 text-xs">{{
              currency.symbol
            }}</span>
            <span class="text-muted-foreground shrink-0 font-mono text-xs tracking-[0.08em]">{{
              currency.code
            }}</span>
          </ComboboxItem>
        </div>
      </ComboboxViewport>
    </ComboboxList>
  </Combobox>
</template>
