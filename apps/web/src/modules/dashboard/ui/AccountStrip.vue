<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue';
import { useMediaQuery, useResizeObserver } from '@vueuse/core';
import { useI18n } from 'vue-i18n';
import { ChevronLeftIcon, ChevronRightIcon, WalletIcon } from '@lucide/vue';
import {
  AccountKindMark,
  AmountLockup,
  amountsHidden,
  cardFillStyle,
  amountEms,
  formatAmountLockup,
  Skeleton,
  type AmountLocale,
} from '@magermoney/ui';
import { ACCOUNT_KIND_KEYS, bankColours, useAccounts, useAccountMoney } from '@/modules/accounts';
import { useCurrencies } from '@/modules/currencies';
import HomeAction from './HomeAction.vue';

defineProps<{ loading?: boolean }>();
const { t, locale } = useI18n();
const { accounts } = useAccounts();
const currencies = useCurrencies();
const { needsCode } = useAccountMoney();
const active = computed(() =>
  accounts.value
    .filter((a) => a.archivedAt === null)
    .sort(
      (a, b) =>
        a.sortOrder - b.sortOrder || a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
    ),
);
const cards = computed(() => {
  const colours = bankColours(accounts.value);
  const pinned = active.value.filter((a) => a.isPinned);
  return (pinned.length ? pinned : active.value.slice(0, 6)).map((a) => {
    const currency = currencies.value.find((c) => c.code === a.currency);
    const digits = a.kind === 'card' ? a.cardLast4?.replace(/\D/g, '').slice(-4) : null;
    const details = [
      a.bank,
      t(ACCOUNT_KIND_KEYS[a.kind]),
      digits && t('dashboard.accounts.ending', { digits }),
    ]
      .filter(Boolean)
      .join(', ');
    const options = {
      code: a.currency,
      scale: currency?.scale ?? 2,
      locale: locale.value as AmountLocale,
      symbol: currency?.kind === 'crypto' ? null : undefined,
      showCode: needsCode.value(a.currency),
    };
    const amount = a.balance ?? '0';
    const parts = formatAmountLockup(amount, options);
    return {
      id: a.id,
      name: a.name,
      kind: a.kind,
      digits,
      details,
      style: cardFillStyle(colours.account(a.id)),
      lockup: a.balance === null && !amountsHidden() ? null : { amount, ...options },
      // A fraction is never smaller than 11 px, the minimum size of a digit here.
      ems: amountEms(parts, 1).toFixed(2),
    };
  });
});
const more = computed(() => active.value.length - cards.value.length);
const low = useMediaQuery('(height < 700px) and (width < 64rem)');
const all = computed(() => more.value > 0 || (low.value && active.value.length > 1));
const strip = useTemplateRef<HTMLUListElement>('strip');
const overflow = ref(false);
const first = ref(0);
const end = ref(false);
const tab = ref(0);
const count = computed(() => cards.value.length + Number(all.value));
function measure() {
  const el = strip.value;
  if (!el) return;
  overflow.value = el.scrollWidth > el.clientWidth + 1;
  end.value = el.scrollLeft >= el.scrollWidth - el.clientWidth - 1;
  const left = el.getBoundingClientRect().left;
  const next = Array.from(el.children).findIndex(
    (child) => child.getBoundingClientRect().left >= left - 1,
  );
  first.value = Math.max(0, next);
  if (!el.contains(document.activeElement)) tab.value = first.value;
}
useResizeObserver(strip, measure);
watch(
  count,
  () => {
    tab.value = 0;
    measure();
  },
  { flush: 'post' },
);
function go(i: number, focus = false) {
  const el = strip.value;
  if (!el) return;
  const n = Math.max(0, Math.min(count.value - 1, i));
  const item = el.children[n] as HTMLElement;
  if (focus) {
    tab.value = n;
    item.querySelector('a')?.focus({ preventScroll: true });
  }
  el.scrollTo({
    left: item.offsetLeft - (el.firstElementChild as HTMLElement).offsetLeft,
    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
  });
}
function keyboard(e: KeyboardEvent) {
  const keys: Record<string, number> = {
    ArrowLeft: tab.value - 1,
    ArrowRight: tab.value + 1,
    Home: 0,
    End: count.value - 1,
  };
  const n = keys[e.key];
  if (n === undefined) return;
  e.preventDefault();
  go(n, true);
}
</script>

<template>
  <section
    class="min-w-0"
    :aria-label="t('accounts.title')"
    :class="low && (cards.length > 0 || loading) && 'low'"
    data-testid="dash-accounts"
  >
    <div
      class="flex flex-wrap items-center min-h-[44px] gap-[8px]"
      :class="low && (cards.length > 0 || loading) && 'sr-only'"
    >
      <Skeleton v-if="loading" class="w-[72px] h-[24px]" />
      <template v-else>
        <h2 class="grow text-base font-medium">
          {{ t('accounts.title') }}
        </h2>
        <template v-if="!low && cards.length > 1 && overflow">
          <span aria-hidden="true" class="text-sm text-muted-foreground whitespace-nowrap">{{
            t('dashboard.accounts.position', {
              n: end ? cards.length : first + 1,
              total: cards.length,
            })
          }}</span>
          <button
            v-for="dir in [-1, 1]"
            :key="dir"
            type="button"
            class="arrow size-[44px] place-items-center rounded-full bg-surface shadow-card disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-ring"
            :aria-label="
              dir === 1 ? t('dashboard.accounts.next') : t('dashboard.accounts.previous')
            "
            :disabled="dir === 1 ? end : first === 0"
            @click="go(first + dir)"
          >
            <component
              :is="dir === 1 ? ChevronRightIcon : ChevronLeftIcon"
              aria-hidden="true"
              :size="18"
            />
          </button>
        </template>
        <RouterLink
          v-if="active.length && !low"
          to="/accounts"
          data-testid="dash-accounts-all"
          class="inline-flex items-center min-h-[44px] min-w-[44px] justify-end text-sm text-accent-foreground outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
        >
          {{ t('dashboard.accounts.all') }}
        </RouterLink>
      </template>
    </div>
    <ul v-if="loading" class="deck overflow-hidden" aria-hidden="true">
      <li v-for="i in 3" :key="i">
        <Skeleton class="w-full rounded-xl" />
      </li>
    </ul>
    <ul
      v-else-if="active.length"
      ref="strip"
      data-testid="dash-strip"
      class="deck relative overflow-x-auto snap-x snap-mandatory scroll-px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      @scroll.passive="measure"
      @keydown="keyboard"
    >
      <li v-for="(card, i) in cards" :key="card.id">
        <RouterLink
          :to="'/accounts/' + card.id"
          :tabindex="tab === i ? 0 : -1"
          :style="card.style"
          data-testid="dash-card"
          class="flex flex-col w-full min-w-0 rounded-xl bg-card-fill border border-card-edge card-gloss text-card-ink shadow-card px-[12px] py-[10px] outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
          @focus="tab = i"
        >
          <span
            class="flex min-h-[18px] items-center justify-between gap-[6px] text-xs"
            aria-hidden="true"
          >
            <AccountKindMark :kind="card.kind" />
            <span v-if="card.digits">•• {{ card.digits }}</span>
          </span>
          <span
            class="name mt-[6px] line-clamp-2 text-sm leading-[1.125rem] font-medium wrap-anywhere hyphens-auto"
            >{{ card.name }}</span
          >
          <span class="sr-only">, {{ card.details }}, </span>
          <span v-if="card.lockup" class="balance @container mt-auto pt-[4px] leading-[1.375rem]">
            <span class="sr-only">{{ t('dashboard.accounts.balance') }} </span>
            <AmountLockup
              wrap
              variant="balance"
              v-bind="card.lockup"
              class="text-start text-[length:clamp(11px,calc(100cqi/var(--ems)),1rem)]"
              :style="{ '--ems': card.ems }"
            />
          </span>
          <span v-else class="balance mt-auto pt-[4px] text-xs">{{ t('accounts.noBalance') }}</span>
        </RouterLink>
      </li>
      <li v-if="all">
        <RouterLink
          to="/accounts"
          data-testid="dash-card-all"
          :tabindex="tab === cards.length ? 0 : -1"
          class="grid w-full place-content-center justify-items-center gap-[4px] rounded-xl bg-surface p-[8px] shadow-card outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
          @focus="tab = cards.length"
        >
          <span class="text-sm font-medium text-accent-foreground">{{
            t('dashboard.accounts.showAll')
          }}</span>
          <span v-if="more" class="text-xs text-muted-foreground">{{
            t('dashboard.accounts.more', { n: more })
          }}</span>
        </RouterLink>
      </li>
    </ul>
    <div v-else class="flex flex-col gap-2" data-testid="dash-accounts-empty">
      <HomeAction
        :icon="WalletIcon"
        :label="t(accounts.length ? 'accounts.empty.cta' : 'readState.firstAccountAction')"
        :to="{ name: 'account-new' }"
      />
      <p class="text-sm text-muted-foreground">
        {{ t('dashboard.accounts.empty') }}
      </p>
    </div>
  </section>
</template>
<style scoped>
.deck {
  display: flex;
  touch-action: pan-x pan-y;
  gap: 10px;
  margin-inline: -1rem;
  padding: 4px 1rem 8px;
}
.deck li {
  flex: none;
  display: flex;
  scroll-snap-align: start;
  min-height: 7rem;
  width: min(12.5rem, max((100% - 20px)/2.32, min(9.25rem, 100% - 44px)));
}
.deck li:only-child {
  width: min(14rem, 62%);
}
.arrow {
  display: none;
}
@media (hover: hover) and (pointer: fine) {
  .arrow {
    display: grid;
  }
}
.low {
  margin-block: -8px -12px;
}
.low li {
  min-height: 4.75rem;
}
.low .card-gloss {
  padding-block: 6px;
}
/* Let fractional glyph advances add up before rounding. Rounding each digit
   in Chromium can wrap a whole group even when the figure fits. */
.balance {
  text-rendering: geometricPrecision;
}
.low .balance {
  line-height: 1.25rem;
  padding-top: 2px;
}
.low .name {
  margin-top: 2px;
  -webkit-line-clamp: 1;
}
</style>
