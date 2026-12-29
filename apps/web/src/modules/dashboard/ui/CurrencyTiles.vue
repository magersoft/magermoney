<script setup lang="ts">
/**
 * Where the money is: a tile a currency with its share, and the accounts of the
 * one that is open. Until one is, the accounts the person starred are listed,
 * for a star promises a place on Home; with no star, all of them while they are
 * few.
 *
 * Hidden, the tiles stand by the letters of their codes and say no share: the
 * largest first would tell which it is.
 */
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';
import { ChevronRightIcon, WalletIcon } from '@lucide/vue';
import {
  AccountKindMark,
  AmountLockup,
  CurrencyIcon,
  amountsHidden,
  currencyFill,
  type AmountLocale,
} from '@magermoney/ui';
import { bankColours, useAccounts, useAccountMoney } from '@/modules/accounts';
import { useCurrencies } from '@/modules/currencies';
import { wholePercents } from '@/shared/money/shares';
import type { CurrencyPart } from '../application/build-dashboard';
import HomeAction from './HomeAction.vue';

/** How many accounts are listed without a star. */
const FEW = 3;

const { currencies } = defineProps<{ currencies: CurrencyPart[]; archived: boolean }>();
const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);
const catalogue = useCurrencies();
const { accounts } = useAccounts();
const colours = computed(() => bankColours(accounts.value));
const { needsCode } = useAccountMoney();

const percent = computed(
  () =>
    new Intl.NumberFormat(locale.value === 'ru' ? 'ru-RU' : 'en-US', {
      style: 'percent',
      maximumFractionDigits: 0,
    }),
);
/** Whole per cent that add up to a hundred. */
const percents = computed(() => {
  const parts = currencies.filter((c) => c.share !== null);
  const whole = wholePercents(parts.map((c) => c.share!));
  return new Map(parts.map((c, i) => [c.code, whole[i]!]));
});
const shareOf = (c: CurrencyPart): string => {
  if (amountsHidden()) return '••';
  if (!c.value) return t('dashboard.where.noRate');
  const whole = percents.value.get(c.code);
  if (whole === undefined) return t('dashboard.capital.debt');
  return whole === 'under' ? t('dashboard.capital.under') : percent.value.format(whole / 100);
};
const tiles = computed(() => {
  const list = amountsHidden()
    ? [...currencies].sort((a, b) => a.code.localeCompare(b.code))
    : currencies;
  return list.map((c) => {
    const { l, c: chroma, h } = currencyFill(c.code);
    const known = catalogue.value.find((x) => x.code === c.code);
    return {
      code: c.code,
      kind: known?.kind ?? ('fiat' as const),
      icon: known?.icon ?? null,
      share: shareOf(c),
      fill: `oklch(${l} ${chroma} ${h})`,
    };
  });
});
const open = ref<string | null>(null);
const all = computed(() => currencies.flatMap((c) => c.accounts));
const rows = computed(() => {
  const chosen = currencies.find((c) => c.code === open.value);
  if (chosen) return chosen.accounts;
  const pinned = all.value.filter((a) => a.isPinned);
  const few = all.value.length <= FEW ? all.value : [];
  /* By nothing that is an amount: `all` goes by currency, the largest first, so a tie is settled by the name. */
  return (pinned.length ? pinned : few).toSorted(
    (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
  );
});
</script>

<template>
  <section class="flex min-w-0 flex-col gap-2" data-testid="dash-accounts">
    <div class="flex items-baseline justify-between gap-3">
      <h2 class="text-base font-medium">
        {{ t('dashboard.where.title') }}
      </h2>
      <RouterLink
        v-if="all.length > 0"
        :to="{ name: 'accounts' }"
        data-testid="dash-accounts-all"
        class="inline-flex items-center justify-end text-sm text-accent-foreground underline-offset-4 outline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-11 pointer-coarse:min-w-11"
      >
        {{ t('dashboard.accounts.all') }}
      </RouterLink>
    </div>

    <div v-if="all.length === 0" class="flex flex-col gap-2" data-testid="dash-accounts-empty">
      <HomeAction
        :icon="WalletIcon"
        :label="t(archived ? 'accounts.empty.cta' : 'readState.firstAccountAction')"
        :to="{ name: 'account-new' }"
      />
      <p class="text-sm text-muted-foreground">
        {{ t('dashboard.accounts.empty') }}
      </p>
    </div>

    <template v-else>
      <div class="currency-tiles">
        <button
          v-for="c in tiles"
          :key="c.code"
          type="button"
          class="flex min-w-0 flex-col items-center gap-0.5 rounded-xl bg-surface px-1 pt-2.5 pb-2 shadow-card outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
          :class="open === c.code && 'currency-open'"
          :aria-expanded="open === c.code"
          :data-testid="`dash-currency-${c.code}`"
          @click="open = open === c.code ? null : c.code"
        >
          <CurrencyIcon
            :code="c.code"
            :kind="c.kind"
            :icon="c.icon"
            :size="20"
            aria-hidden="true"
          />
          <span
            class="text-base font-semibold tabular-nums"
            :aria-hidden="amountsHidden() || undefined"
            >{{ c.share }}</span
          >
          <span class="max-w-full truncate text-xs text-muted-foreground">{{ c.code }}</span>
          <span
            aria-hidden="true"
            class="mt-1 h-[5px] w-[26px] rounded-full"
            :style="{ background: c.fill }"
          />
        </button>
      </div>
      <ul v-if="rows.length" class="flex flex-col" data-testid="dash-account-rows">
        <li v-for="a in rows" :key="a.id">
          <RouterLink
            :to="{ name: 'account', params: { id: a.id } }"
            class="@container/row -mx-2 flex min-h-14 items-center gap-[12px] rounded-lg px-2 py-2 outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-ring"
          >
            <AccountKindMark :fill="colours.account(a.id)" :kind="a.kind" />
            <span class="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3">
              <span class="flex w-max max-w-full min-w-0 grow flex-col">
                <span class="text-base leading-6 break-words">{{ a.name }}</span>
                <span v-if="a.bank" class="text-sm break-words text-muted-foreground">{{
                  a.bank
                }}</span>
              </span>
              <AmountLockup
                class="ms-auto max-w-full min-w-0 text-base"
                :amount="a.balance.toString()"
                :code="a.balance.currency.code"
                :scale="a.balance.currency.scale"
                :symbol="a.balance.currency.kind === 'crypto' ? null : undefined"
                :show-code="needsCode(a.balance.currency.code)"
                :locale="amountLocale"
              />
            </span>
            <ChevronRightIcon
              aria-hidden="true"
              class="size-4 shrink-0 text-muted-foreground @max-[10rem]/row:hidden"
            />
          </RouterLink>
        </li>
      </ul>
    </template>
  </section>
</template>

<style scoped>
.currency-tiles {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(max(4.5rem, 22%), 1fr));
  gap: 6px;
}
.currency-open {
  outline: 2px solid var(--ring);
}
</style>
