<script setup lang="ts">
import { computed, ref, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { ChevronDownIcon } from '@lucide/vue';
import {
  announce,
  CurrencyIcon,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from '@magermoney/ui';
import { useCurrencies, useCurrencyOptions } from '@/modules/currencies';
import { formatDay, type DateLocale } from '@/shared/dates/format';
import { useDisplayCurrency } from '../application/use-display-currency';
import { useRates } from '../application/use-rates';

const { note } = defineProps<{ title: string; testid: string; note: string | null }>();
const { t, locale } = useI18n();
const { options, current, set } = useDisplayCurrency();
function choose(code: unknown) {
  if (typeof code !== 'string' || code === current.value) return;
  set(code);
  announce(`${t('a11y.displayCurrency')} ${current.value}`);
}
const currencies = useCurrencyOptions(useCurrencies());
// The screen may still be loading when the bar appears, or change tabs in place.
const open = ref(false);
const trigger = useTemplateRef<HTMLButtonElement>('trigger');
const rates = useRates(
  undefined,
  computed(() => open.value && !note),
);
function rateNote(code: string) {
  if (note) return;
  if (code === 'USD') return t('money.quoteBase');
  const date = rates.rows.value.find((row) => row.base === code)?.date;
  if (date) return t('rates.note.at', { date: formatDay(date, locale.value as DateLocale) });
  return rates.isLoading.value ? '…' : t('rates.noRate');
}
const items = computed(() =>
  options.value.map((code) => {
    const currency = currencies.value.find((c) => c.code === code);
    return {
      code,
      name: currency?.name ?? code,
      kind: currency?.kind ?? 'fiat',
      note: rateNote(code),
    };
  }),
);
</script>
<template>
  <DropdownMenu v-model:open="open">
    <DropdownMenuTrigger as-child>
      <button
        ref="trigger"
        type="button"
        data-testid="display-currency"
        class="mx-auto flex min-h-[44px] min-w-[44px] max-w-full flex-col items-center justify-center rounded-md outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
        :aria-label="t('money.changeDisplay', { title, code: current })"
      >
        <span :data-testid="testid" class="max-w-full hyphens-auto wrap-anywhere">{{ title }}</span>
        <span
          class="flex items-center gap-1 font-mono text-xs font-medium tracking-wide text-accent-foreground"
          >{{ current }}<ChevronDownIcon class="size-3" aria-hidden="true"
        /></span>
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent
      :aria-label="t('a11y.displayCurrency')"
      align="center"
      :side-offset="8"
      :collision-padding="8"
      class="w-72 max-w-[calc(100vw-16px)] rounded-xl p-[6px] motion-reduce:animate-none"
      @close-auto-focus.prevent="trigger?.focus({ preventScroll: true })"
    >
      <DropdownMenuRadioGroup :model-value="current" @update:model-value="choose">
        <DropdownMenuRadioItem
          v-for="item in items"
          :key="item.code"
          :value="item.code"
          class="min-h-[44px] gap-[8px] rounded-lg py-2 pl-[6px] pr-[max(32px,1.6rem)] data-[state=checked]:bg-surface-sunken data-[state=checked]:font-semibold focus:ring-2 focus:ring-inset focus:ring-ring"
        >
          <span aria-hidden="true" class="shrink-0 [&_svg]:size-[20px]!"
            ><CurrencyIcon :code="item.code" :kind="item.kind" :size="20"
          /></span>
          <span
            class="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-2 wrap-anywhere"
          >
            <span v-if="item.name !== item.code">{{ item.name }}</span>
            <span class="font-mono text-xs">{{ item.code }}</span>
            <span v-if="item.note" class="basis-full text-xs font-normal text-muted-foreground">{{
              item.note
            }}</span>
          </span>
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      <p v-if="note" class="px-2 py-1.5 text-xs text-muted-foreground wrap-anywhere">
        {{ note }}
      </p>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
