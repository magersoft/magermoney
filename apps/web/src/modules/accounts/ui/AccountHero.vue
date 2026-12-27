<script setup lang="ts">
/**
 * The account, as the thing its card is a small picture of: the whole head of
 * the screen in the card's colour, the balance as large as it goes, and the
 * last twelve months as discs on the shaft (docs/design/direction.md, «Вал»).
 * The radius is the balance the month ended with; bare shaft is a time before
 * the account had one.
 *
 * The months are chosen with a native slider lying over the picture: a finger
 * runs along the discs, the arrow keys step them, and a screen reader hears the
 * month and its balance. Its thumb is as wide as one month, so its travel and
 * the discs' places are the same thing.
 */
import { computed, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { useElementSize } from '@vueuse/core';
import type { AccountDto } from '@magermoney/contracts';
import type { IsoDate } from '@magermoney/domain';
import {
  AmountLockup,
  HeroAmount,
  cardFill,
  cardFillStyle,
  currencyFill,
  formatAmountLockup,
  plainAmount,
  type AmountLocale,
} from '@magermoney/ui';
import { formatMonth, type DateLocale } from '@/shared/dates/format';
import { ShaftStage, stageBox, type ShaftBody } from '@/shared/shaft';
import type { AccountMonth } from '../application/account-year';
import { cardExpiry } from '../domain/account-card';
import { ACCOUNT_KIND_KEYS } from '../domain/labels';

const { account, scale, months, change } = defineProps<{
  account: AccountDto;
  scale: number;
  /** Oldest first; empty while the journal is on its way or when it did not come. */
  months: readonly AccountMonth[];
  /** What the month being read did to the balance: signed, exact. Null when there is nothing to say. */
  change: string | null;
}>();
const month = defineModel<IsoDate>('month', { required: true });

const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);
const dateLocale = computed(() => locale.value as DateLocale);

const fill = computed(() => cardFill(currencyFill(account.currency), account.colorway));
const paint = computed(() => cardFillStyle(currencyFill(account.currency), account.colorway));

/** The discs are metal that has caught the colour they stand on, light on a deep card and dark on a pale one. */
const tint = computed(() =>
  fill.value.ink === 'light'
    ? { l: 0.87, c: Math.min(0.045, fill.value.c * 0.3), h: fill.value.h }
    : { l: 0.36, c: Math.min(0.06, fill.value.c * 0.35), h: fill.value.h },
);
const panel = computed(() => ({ tint: fill.value, deep: fill.value.ink === 'light' }));
const body = computed<ShaftBody>(() => ({
  kind: 'slots',
  slots: months.length,
  discs: months.flatMap((m, slot) =>
    m.balance === null ? [] : [{ id: m.month, slot, height: m.height, tint: tint.value }],
  ),
}));

const at = computed(() => months.findIndex((m) => m.month === month.value));
const picked = computed(() => months[at.value] ?? null);
const isNow = computed(() => at.value === months.length - 1);

const written = (amount: string) =>
  plainAmount(
    formatAmountLockup(amount, { code: account.currency, scale, locale: amountLocale.value }),
  );
const changed = computed(() =>
  change === null
    ? null
    : t('accounts.year.change', {
        amount: plainAmount(
          formatAmountLockup(change, {
            code: account.currency,
            scale,
            locale: amountLocale.value,
            signed: true,
          }),
        ),
      }),
);
const spoken = computed(() => {
  if (!picked.value) return undefined;
  const name = formatMonth(picked.value.month, dateLocale.value);
  return picked.value.balance === null
    ? t('accounts.year.none', { month: name })
    : t('accounts.year.held', { month: name, amount: written(picked.value.balance) });
});

function pick(event: Event) {
  const chosen = months[Number((event.target as HTMLInputElement).value)];
  if (chosen) month.value = chosen.month;
}

/* The slider covers exactly the body, so the two agree on where a month is. */
const stage = useTemplateRef<HTMLElement>('stage');
const { width, height } = useElementSize(stage);
const reach = computed(() => {
  const { from, to } = stageBox(width.value, height.value);
  return {
    left: `${from}px`,
    width: `${to - from}px`,
    '--slot': `${(to - from) / months.length}px`,
  };
});

/** One letter a month is enough to count along a year; the full name is read out above. */
const initial = (iso: IsoDate) => formatMonth(iso, dateLocale.value).charAt(0);

/** What a payment card is known by, on one line. */
const cardLine = computed(() =>
  account.kind !== 'card'
    ? null
    : [
        [account.cardNetwork, account.cardTier].filter(Boolean).join(' '),
        account.cardLast4 ? `•• ${account.cardLast4}` : '',
        cardExpiry(account.cardExpires) ?? '',
      ]
        .filter(Boolean)
        .join(' · '),
);
</script>

<template>
  <header
    data-testid="account-card"
    data-slot="account-hero"
    :style="paint"
    class="bg-card-fill card-gloss text-card-ink border-card-edge -mx-4 -mt-6 flex flex-col overflow-hidden rounded-b-2xl px-4 pt-3 pb-4 md:mx-0 md:mt-0 md:rounded-2xl md:border md:px-8 md:pt-6"
  >
    <div class="flex items-start gap-3">
      <div class="min-w-0 flex-1 pt-2.5 md:pt-0">
        <!-- The bar carries this on a phone; a wide window's bar carries the links. -->
        <h1
          class="sr-only truncate text-2xl font-semibold tracking-[-0.01em] md:not-sr-only"
          data-testid="account-name"
        >
          {{ account.name }}
        </h1>
        <p class="text-sm">
          {{ t(ACCOUNT_KIND_KEYS[account.kind]) }} · {{ account.bank }} · {{ account.country }}
        </p>
        <p v-if="cardLine" class="text-sm" data-testid="account-card-line">
          {{ cardLine }}
        </p>
      </div>
      <div class="flex shrink-0 items-center">
        <slot name="actions" />
      </div>
    </div>

    <HeroAmount
      class="mt-2 [--hero-size:3.5rem] lg:[--hero-size:5.5rem]"
      data-testid="account-balance"
      :amount="account.balance ?? '0'"
      :code="account.currency"
      :scale="scale"
      :locale="amountLocale"
    />
    <p v-if="!account.balance" class="text-sm">
      {{ t('accounts.noBalance') }}
    </p>

    <div
      v-if="months.some((m) => m.balance !== null)"
      data-testid="account-year"
      class="mt-1 flex flex-col"
    >
      <div
        ref="stage"
        class="relative -mx-4 h-48 rounded-xl outline-current has-focus-visible:outline-2 has-focus-visible:-outline-offset-4 md:mx-0 lg:h-64"
      >
        <ShaftStage class="h-full" :body="body" :active="isNow ? null : month" :panel="panel" />
        <input
          v-if="width > 0 && at !== -1"
          type="range"
          min="0"
          :max="months.length - 1"
          step="1"
          :value="at"
          :aria-label="t('accounts.year.label')"
          :aria-valuetext="spoken"
          data-testid="account-year-pick"
          class="year-pick absolute inset-y-0 cursor-pointer"
          :style="reach"
          @input="pick"
        />
      </div>
      <ol
        aria-hidden="true"
        class="-mx-4 flex text-xs md:mx-0"
        :style="{ paddingInline: reach.left }"
      >
        <li
          v-for="m in months"
          :key="m.month"
          class="flex-1 text-center"
          :class="m.month === month ? 'font-semibold underline underline-offset-4' : ''"
        >
          {{ initial(m.month) }}
        </li>
      </ol>
      <!-- The balance of the running month is the headline above, so here it says only what changed. -->
      <p
        v-if="picked"
        data-testid="account-year-reading"
        class="mt-3 flex min-h-6 flex-wrap items-baseline gap-x-2 text-sm"
      >
        <span>{{ formatMonth(picked.month, dateLocale) }}</span>
        <span v-if="picked.balance === null">{{ t('accounts.year.notYet') }}</span>
        <AmountLockup
          v-else-if="!isNow"
          class="text-base"
          :amount="picked.balance"
          :code="account.currency"
          :scale="scale"
          :locale="amountLocale"
        />
        <span v-if="picked.balance !== null && changed" data-testid="account-year-change">{{
          changed
        }}</span>
      </p>
    </div>
  </header>
</template>

<style scoped>
/* The picture under it is what is seen; the slider is what is held. */
.year-pick {
  margin: 0;
  appearance: none;
  background: none;
  outline: none;
  opacity: 0;
  touch-action: pan-y;
}
.year-pick::-webkit-slider-thumb {
  appearance: none;
  width: var(--slot);
  height: 100%;
}
.year-pick::-webkit-slider-runnable-track {
  height: 100%;
}
.year-pick::-moz-range-thumb {
  width: var(--slot);
  height: 100%;
  border: 0;
  border-radius: 0;
}
</style>
