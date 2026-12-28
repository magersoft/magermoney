<script setup lang="ts">
/**
 * The month by category, once: the name, the sum and how much of the month it
 * is, all in one line. A ring needs a legend to be read, and the legend says
 * every name and sum again; here the picture and its words are the same row.
 *
 * The whole month is the full length, so a bar is the part of the figure that
 * stands over the list. A row is also the filter: press it and the list keeps
 * that category, press it again and it is let go.
 *
 * Hidden, neither the order nor a length may tell an amount: the rows go in the
 * person's own order of categories, and only the tracks are left.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { CheckIcon } from '@lucide/vue';
import type { Money } from '@magermoney/domain';
import { AmountLockup, ProgressRule, amountsHidden, type AmountLocale } from '@magermoney/ui';
import type { ExpenseGroup } from '../application/expense-groups';

const { groups, whole, picked } = defineProps<{
  groups: readonly ExpenseGroup[];
  /** What the month costs: the full length. */
  whole: Money;
  picked: string | null;
}>();
const emit = defineEmits<{ pick: [id: string | null] }>();

const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);
/** For drawing only (ADR 0001). */
const max = computed(() => whole.amount.toNumber());
const rows = computed(() =>
  amountsHidden() ? groups : [...groups].sort((a, b) => b.total.amount.comparedTo(a.total.amount)),
);
</script>

<template>
  <ul class="flex flex-col" :aria-label="t('expenses.filter.title')" data-testid="expenses-shares">
    <li v-for="g in rows" :key="g.category.id">
      <button
        type="button"
        class="flex min-h-14 w-full flex-col justify-center gap-1.5 rounded-lg px-2 py-2 text-start outline-offset-[-2px] transition-colors duration-fast ease-out-quart hover:bg-surface-sunken/60 focus-visible:outline-2 focus-visible:outline-ring aria-pressed:bg-surface-sunken motion-reduce:transition-none"
        :aria-pressed="picked === g.category.id"
        :data-testid="`expenses-share-${g.category.id}`"
        @click="emit('pick', picked === g.category.id ? null : g.category.id)"
      >
        <span class="flex flex-wrap items-baseline justify-between gap-x-3">
          <span class="flex min-w-0 items-center gap-1.5 text-sm font-medium wrap-anywhere">
            <span v-if="g.category.icon" aria-hidden="true">{{ g.category.icon }}</span>
            {{ g.category.name }}
            <CheckIcon
              v-if="picked === g.category.id"
              aria-hidden="true"
              class="size-[16px] shrink-0"
            />
          </span>
          <AmountLockup
            v-if="g.priced"
            class="ms-auto text-[min(var(--text-sm),7vw)]"
            :amount="g.total.toString()"
            variant="out"
            :code="g.total.currency.code"
            :scale="g.total.currency.scale"
            :locale="amountLocale"
          />
          <span v-else class="ms-auto text-xs text-muted-foreground">
            {{ t('expenses.noRate') }}
          </span>
        </span>
        <!-- The sum beside it says the same; a second voice for it would only be noise. -->
        <span aria-hidden="true" class="block w-full">
          <ProgressRule
            class="h-1.5 bg-surface-sunken [button[aria-pressed=true]_&]:bg-surface"
            :value="g.total.amount.toNumber()"
            :max="max"
          />
        </span>
      </button>
    </li>
  </ul>
</template>
