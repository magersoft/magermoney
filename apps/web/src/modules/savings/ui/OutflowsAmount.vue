<script setup lang="ts">
/**
 * «Ушло» of a month, in the table and on the month's own screen. It is what
 * came in less what was put aside, so it goes below zero when more was added
 * to the accounts than was recorded as received. A negative spending says
 * nothing to anybody; the words say what happened, with the same amount.
 *
 * Which of the two it is tells an amount, so hidden it is always the mask.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { Money } from '@magermoney/domain';
import { AmountLockup, amountsHidden } from '@magermoney/ui';
import { lockup } from './lockup';

const { amount, amountClass = '' } = defineProps<{ amount: Money; amountClass?: string }>();
const { locale } = useI18n();
const beyond = computed(() => {
  const shown = amount.round();
  return !amountsHidden() && shown.isNegative() && !shown.isZero()
    ? { ...lockup(amount, locale.value), amount: shown.amount.abs().toFixed() }
    : null;
});
</script>

<template>
  <span>
    <i18n-t
      v-if="beyond"
      keypath="close.result.outflowsBeyond"
      tag="span"
      scope="global"
      class="text-[0.86em] text-balance text-muted-foreground"
      data-testid="outflows-beyond"
    >
      <template #amount>
        <AmountLockup v-bind="beyond" class="font-medium whitespace-nowrap text-ink" />
      </template>
    </i18n-t>
    <AmountLockup v-else v-bind="lockup(amount, locale)" variant="out" :class="amountClass" />
  </span>
</template>
