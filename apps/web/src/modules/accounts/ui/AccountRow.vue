<script setup lang="ts">
/**
 * One account as a line of the list, and the same line in the archive.
 *
 * On the left what kind of account it is, in the colour of the account. On the right what it holds, in its own currency first and, where
 * that is not the display currency, what it is worth there — the line accounts
 * in different currencies are compared by. A balance nobody has updated for long
 * says so at the end of the quiet line. Both amounts go under the name where
 * the two do not fit beside each other.
 */
import { computed } from 'vue';
import { StarIcon } from '@lucide/vue';
import { useCountryWords } from '@/shared/countries/words';
import type { Money } from '@magermoney/domain';
import {
  AccountKindMark,
  AmountLockup,
  amountsHidden,
  type CardFill,
  type AmountLocale,
} from '@magermoney/ui';
import type { AccountListRow } from '../application/account-list';
import { ACCOUNT_KIND_KEYS } from '../domain/labels';

const {
  row,
  fill,
  needsCode,
  open = false,
} = defineProps<{
  row: AccountListRow;
  fill: CardFill;
  /** Whether this currency's sign belongs to another currency on the screen too. */
  needsCode: (code: string) => boolean;
  /** Stands open beside the list. */
  open?: boolean;
}>();
const { t, locale } = useCountryWords();

const about = computed(() =>
  [
    row.credit ? t('accounts.credit') : t(ACCOUNT_KIND_KEYS[row.kind]),
    row.last4 && `••\u00a0${row.last4}`,
    row.bank,
    row.country && t(`country.${row.country}`),
  ]
    .filter(Boolean)
    .join(' · '),
);
/** Hidden, no row says it: the one nobody wrote a balance for would be the odd one out. */
const age = computed(() =>
  row.oldFor === null || amountsHidden()
    ? null
    : t('accounts.old.row', { n: row.oldFor }, row.oldFor),
);
/** Hidden, an account nobody wrote a balance for looks like any other. */
const written = computed(() => row.written || amountsHidden());

const lockup = (money: Money) => ({
  amount: money.round().toString(),
  code: money.currency.code,
  scale: money.currency.scale,
  symbol: money.currency.kind === 'crypto' ? null : undefined,
  locale: locale.value as AmountLocale,
  showCode: needsCode(money.currency.code),
});
</script>

<template>
  <RouterLink
    :to="`/accounts/${row.id}`"
    :data-testid="`account-row-${row.id}`"
    :aria-current="open ? 'true' : undefined"
    class="hover:bg-muted aria-[current=true]:bg-accent flex flex-wrap items-start justify-between gap-x-3 gap-y-1 rounded-lg px-[8px] py-2 transition-colors duration-fast focus-visible:outline-2 focus-visible:outline-ring"
  >
    <!-- As wide as its longest word at least: the amounts go under it before a name is cut in the middle. -->
    <span class="flex w-min max-w-full min-w-0 shrink-0 grow basis-auto items-start gap-3">
      <AccountKindMark :fill="fill" :kind="row.kind" class="mt-0.5" />
      <span class="min-w-0 flex-1">
        <span class="block text-base leading-6 break-words">{{ row.name }}</span>
        <span class="block text-sm text-muted-foreground break-words">
          <span v-if="row.pinned" data-slot="account-pinned">
            <StarIcon aria-hidden="true" class="inline size-3.5 fill-current align-[-0.1em]" />
            <span class="sr-only">{{ t('accounts.pinned') }}</span>
          </span>
          {{ about }}
        </span>
        <span
          v-if="age"
          class="block text-sm text-muted-foreground break-words"
          data-testid="account-row-old"
          >{{ age }}</span
        >
      </span>
    </span>
    <span class="ms-auto flex max-w-full flex-col items-end text-end">
      <AmountLockup
        v-if="written"
        wrap
        v-bind="lockup(row.balance)"
        class="text-base leading-6"
        data-testid="account-row-own"
      />
      <span v-else class="text-sm leading-6 text-muted-foreground">{{
        t('accounts.noBalance')
      }}</span>
      <span
        v-if="written && row.converted !== undefined && (row.converted || !amountsHidden())"
        data-testid="account-row-converted"
        class="max-w-full text-sm text-muted-foreground"
      >
        <AmountLockup
          v-if="row.converted"
          wrap
          v-bind="lockup(row.converted)"
          class="font-medium"
        />
        <template v-else>{{ t('accounts.noRate') }}</template>
      </span>
    </span>
  </RouterLink>
</template>
