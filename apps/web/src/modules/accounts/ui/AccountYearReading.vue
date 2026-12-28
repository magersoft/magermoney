<script setup lang="ts">
/** The month being read, in two lines in every state: what it did, and between which two balances. */
import { useI18n } from 'vue-i18n';
import { AmountLockup, type AmountLocale } from '@magermoney/ui';
import type { IsoDate } from '@magermoney/domain';
import { formatMonth, type DateLocale } from '@/shared/dates/format';

const { code, scale } = defineProps<{
  month: IsoDate;
  code: string;
  scale: number;
  opening: string;
  closing: string;
  change: string;
  /** The month is not over: it began with one balance and has no last one yet. */
  isNow: boolean;
  /** Nobody had written a balance by the end of it. */
  blank: boolean;
}>();
const { t, locale } = useI18n();
const lockup = (amount: string) => ({ amount, code, scale, locale: locale.value as AmountLocale });
</script>

<template>
  <div class="@container min-w-0 flex-1">
    <p class="flex min-h-6 flex-wrap items-baseline justify-between gap-x-3 text-base font-medium">
      <span>{{ formatMonth(month, locale as DateLocale) }}</span>
      <AmountLockup
        v-if="!blank"
        wrap
        v-bind="lockup(change)"
        variant="change"
        data-testid="account-year-change"
      />
    </p>
    <p class="min-h-5 text-sm text-muted-foreground">
      <template v-if="blank">
        {{ t('accounts.year.notYet') }}
      </template>
      <!-- Keep the opening balance on its own line at large text sizes, even
           when it turns out shorter than the balance standing in for it. -->
      <i18n-t
        v-else
        :class="isNow && '@max-[8rem]:flex @max-[8rem]:flex-col @max-[8rem]:items-start'"
        :keypath="isNow ? 'accounts.year.began' : 'accounts.year.wentFrom'"
        tag="span"
        scope="global"
      >
        <template #from>
          <AmountLockup wrap v-bind="lockup(opening)" class="text-ink" />
        </template>
        <template #to>
          <AmountLockup wrap v-bind="lockup(closing)" class="text-ink" />
        </template>
      </i18n-t>
    </p>
  </div>
</template>
