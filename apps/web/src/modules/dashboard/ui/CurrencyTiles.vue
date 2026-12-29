<script setup lang="ts">
/**
 * Hidden, the tiles stand by the letters of their codes and say no share: the
 * largest first would tell which it is.
 */
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';
import { ChevronRightIcon, PlusIcon, MinusIcon } from '@lucide/vue';
import {
  AccountKindMark,
  AmountLockup,
  CurrencyIcon,
  amountsHidden,
  type AmountLocale,
} from '@magermoney/ui';
import { bankColours, useAccounts, useAccountMoney } from '@/modules/accounts';
import { useCurrencies } from '@/modules/currencies';
import { foldedPercent, wholePercents } from '@/shared/money/shares';
import { positiveCurrencyTotal, type CurrencyPart } from '../application/build-dashboard';
const { currencies } = defineProps<{ currencies: CurrencyPart[] }>();
const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);
const catalogue = useCurrencies();
const { accounts } = useAccounts();
const unwritten = computed(
  () => new Set(accounts.value.filter((a) => a.balance === null).map((a) => a.id)),
);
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
const expanded = ref(false);
const folded = computed(() => currencies.length > 4 && !expanded.value);
const remaining = computed(() => {
  if (amountsHidden()) return '••';
  const rest = currencies.slice(3);
  const sum = positiveCurrencyTotal(rest);
  if (sum.gt(0)) {
    const visible = currencies.slice(0, 3).map((c) => percents.value.get(c.code) ?? 0);
    const left = foldedPercent(sum, positiveCurrencyTotal(currencies), visible);
    return left === 'under' ? t('dashboard.capital.under') : percent.value.format(left / 100);
  }
  if (rest.some((c) => c.share === 0)) return percent.value.format(0);
  if (rest.every((c) => !c.value)) return t('dashboard.where.noRate');
  return rest.some((c) => !c.value) ? '–' : t('dashboard.capital.debt');
});
const tiles = computed(() => {
  const list = amountsHidden()
    ? [...currencies].sort((a, b) => a.code.localeCompare(b.code))
    : currencies;
  return (folded.value ? list.slice(0, 3) : list).map((c) => {
    const known = catalogue.value.find((x) => x.code === c.code);
    return {
      code: c.code,
      kind: known?.kind ?? ('fiat' as const),
      icon: known?.icon ?? null,
      share: shareOf(c),
      word: !amountsHidden() && c.share === null,
    };
  });
});
const open = ref<string | null>(null);
const rows = computed(
  () =>
    currencies.find(
      (c) => c.code === open.value && tiles.value.some((tile) => tile.code === c.code),
    )?.accounts ?? [],
);
</script>

<template>
  <section class="flex min-w-0 flex-col gap-2" data-testid="dash-currencies">
    <h2 class="text-base font-medium">
      {{ t('dashboard.where.title') }}
    </h2>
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
        <CurrencyIcon :code="c.code" :kind="c.kind" :icon="c.icon" :size="20" aria-hidden="true" />
        <span
          :class="c.word ? 'text-xs font-medium' : 'text-base font-semibold'"
          class="tabular-nums wrap-anywhere"
          :aria-hidden="amountsHidden() || undefined"
          >{{ c.share }}</span
        >
        <span class="max-w-full wrap-anywhere text-xs text-muted-foreground">{{ c.code }}</span>
      </button>
      <button
        v-if="currencies.length > 4"
        type="button"
        class="grid min-h-[4.75rem] place-content-center justify-items-center gap-0.5 rounded-xl bg-surface px-1 py-2.5 text-xs text-muted-foreground shadow-card wrap-anywhere outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
        :aria-expanded="expanded"
        data-testid="dash-more"
        @click="expanded = !expanded"
      >
        <component :is="expanded ? MinusIcon : PlusIcon" aria-hidden="true" :size="20" />
        <span
          v-if="folded"
          class="text-ink"
          :class="
            remaining.includes('%') || amountsHidden()
              ? 'text-base font-semibold'
              : 'text-xs font-medium'
          "
          :aria-hidden="amountsHidden() || remaining === '–' || undefined"
          >{{ remaining }}</span
        >
        {{
          expanded
            ? t('dashboard.where.less')
            : t('dashboard.where.more', { n: currencies.length - 3 })
        }}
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
            <span
              v-if="!amountsHidden() && unwritten.has(a.id)"
              class="ms-auto text-sm text-muted-foreground"
            >
              {{ t('accounts.noBalance') }}
            </span>
            <AmountLockup
              v-else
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
  </section>
</template>

<style scoped>
.currency-tiles {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(max(4rem, 22%), 1fr));
  gap: 6px;
}
.currency-open {
  outline: 2px solid var(--ring);
}
</style>
