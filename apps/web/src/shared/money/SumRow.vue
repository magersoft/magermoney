<script setup lang="ts">
/**
 * One sum of a period with the day it is for: two of them stand one under the
 * other and are not a list of things to open. Where the name and the amount do
 * not fit in a line, the amount goes under.
 */
import type { Money } from '@magermoney/domain';
import { AmountLockup, type AmountLocale, type AmountVariant } from '@magermoney/ui';

defineProps<{
  label: string;
  note: string;
  amount: Money;
  variant: AmountVariant;
  locale: AmountLocale;
}>();
</script>

<template>
  <p class="flex min-h-14 flex-wrap items-center gap-x-3 px-2 py-2">
    <span class="flex min-w-0 flex-[1_1_8rem] flex-col">
      <span class="text-sm font-medium hyphens-auto">{{ label }}</span>
      <span class="text-xs text-muted-foreground">{{ note }}</span>
    </span>
    <AmountLockup
      wrap
      class="ms-auto text-base font-medium"
      :variant="variant"
      :amount="amount.round().toString()"
      :code="amount.currency.code"
      :scale="amount.currency.scale"
      :locale="locale"
    />
  </p>
</template>
