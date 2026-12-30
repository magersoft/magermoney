<script setup lang="ts">
/**
 * The account, as the thing its card is a small picture of: a head in the
 * card's colour with the balance as large as it goes, and under it the same
 * relief Home has, of this account alone (docs/design/direction.md, «Рельеф»).
 * Twelve months, one colour, the card's own; the scale starts at zero and
 * a month before the account had a balance is an empty place.
 *
 * A month is read by a finger along the relief, by the arrow keys or in the
 * calendar, and everything on the screen is then about that month.
 *
 * While amounts are hidden, an account or a month nobody wrote a balance for
 * looks like any other, here as in the list (`AccountRow`).
 */
import { DisplayEquivalent } from '@/modules/rates';
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { AccountDto } from '@magermoney/contracts';
import { maskCardNumber, type IsoDate } from '@magermoney/domain';
import {
  HeroAmount,
  Skeleton,
  amountsHidden,
  type CardFill,
  cardFillStyle,
  formatAmountLockup,
  hiddenAmountLabel,
  lockupLabel,
  plainAmount,
  type AmountLocale,
} from '@magermoney/ui';
import { formatMonth, formatMonthShort, type DateLocale } from '@/shared/dates/format';
import { useDark } from '@/shared/theme';
import { fitsBar } from '@/shared/layout/page-bar';
import { MonthSteps, ReliefStage, reliefScale, scaleEnd, type ReliefBody } from '@/shared/relief';
import type { AccountMonth } from '../application/account-year';
import { cardExpiry } from '../domain/account-card';
import { ACCOUNT_KIND_KEYS } from '../domain/labels';
import AccountYearReading from './AccountYearReading.vue';

const {
  account,
  fill,
  heading = 'h1',
  scale,
  months,
  loading = false,
  opening,
  change,
} = defineProps<{
  account: AccountDto;
  fill: CardFill;
  /** The name is the screen's heading, unless the screen is named by the list beside it. */
  heading?: 'h1' | 'h2';
  scale: number;
  /** Oldest first; empty while the journal is on its way or when it did not come. */
  months: readonly AccountMonth[];
  /** The journal is on its way: the year keeps its place empty. */
  loading?: boolean;
  /** What the month being read began with, and what it did to that: exact. */
  opening: string;
  change: string;
}>();
const month = defineModel<IsoDate>('month', { required: true });

const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);
const dateLocale = computed(() => locale.value as DateLocale);

const paint = computed(() => cardFillStyle(fill));
const dark = useDark();
/** A black face and its shadow are identical. Give the side room to darken.
 * On a light page, dim very pale fills along their original hue. Only the
 * relief needs this, in both the flat drawing and the lit scene. */
function tint() {
  const { l, c, h } = fill;
  if (l < (dark.value ? 0.4 : 0.3)) return { l: dark.value ? 0.7 : 0.45, c, h };
  if (!dark.value && l > 0.8) return { l: 0.6, c: (c * 0.6) / l, h };
  return fill;
}

const body = computed<ReliefBody>(() => {
  const drawn = months.map((m, i) => ({
    id: m.month,
    january: m.month.slice(5, 7) === '01',
    state:
      m.balance === null
        ? ('gap' as const)
        : i === months.length - 1
          ? ('open' as const)
          : ('closed' as const),
    layers: m.balance === null ? [] : [{ code: account.currency, value: m.value }],
  }));
  return { months: drawn, ...reliefScale(drawn) };
});

const at = computed(() => months.findIndex((m) => m.month === month.value));
const picked = computed(() => months[at.value] ?? null);
/** Nobody had written a balance by the end of that month. */
const blank = computed(() => picked.value?.balance === null && !amountsHidden());
const isNow = computed(() => at.value === months.length - 1);

/** In the words of the slider, and at the ends of the scale the way the lockups beside it are set. */
const parts = (amount: string, digits: number) =>
  formatAmountLockup(amount, {
    code: account.currency,
    scale: digits,
    locale: amountLocale.value,
  });
const end = (value: number) => {
  const { amount, scale: digits } = scaleEnd(value, scale);
  return lockupLabel(parts(amount, digits));
};
const ends = computed(() => ({ top: end(body.value.limit), bottom: end(-body.value.depth) }));

const spoken = computed(() => {
  if (!picked.value) return undefined;
  const name = formatMonth(picked.value.month, dateLocale.value);
  if (blank.value) return t('accounts.year.none', { month: name });
  return amountsHidden()
    ? `${name}. ${hiddenAmountLabel()}`
    : t('accounts.year.held', {
        month: name,
        amount: plainAmount(parts(picked.value.balance ?? '0', scale)),
        change: plainAmount(
          formatAmountLockup(change, {
            code: account.currency,
            scale,
            locale: amountLocale.value,
            signed: true,
          }),
        ),
      });
});
/* Every month is offered; the stage writes the ones it has room for. */
const ticks = computed(() =>
  months.map((m, i) => ({ month: i, label: formatMonthShort(m.month, dateLocale.value) })),
);

/** What a payment card is known by, on one line. */
const cardLine = computed(() =>
  account.kind !== 'card'
    ? null
    : [
        [account.cardNetwork, account.cardTier]
          .map((text) => maskCardNumber(text ?? ''))
          .filter(Boolean)
          .join(' '),
        account.cardLast4 ? `•• ${account.cardLast4}` : '',
        cardExpiry(account.cardExpires) ?? '',
      ]
        .filter(Boolean)
        .join(' · '),
);
</script>

<template>
  <div data-slot="account-hero" class="flex flex-col gap-3 md:gap-5">
    <header
      data-testid="account-card"
      :style="paint"
      :class="fill.l === 0 && 'border'"
      class="bg-card-fill card-gloss text-card-ink border-card-edge -mx-4 -mt-[var(--rise,1.5rem)] flex flex-col overflow-hidden rounded-b-2xl px-4 pt-4 pb-3 md:mx-0 md:mt-0 md:rounded-2xl md:border md:px-6 md:pt-5 md:pb-5"
    >
      <!-- The two buttons go under the text where enlarged letters need the whole line. -->
      <div class="flex flex-wrap items-start gap-x-3">
        <div class="w-min max-w-full min-w-0 shrink-0 grow basis-auto pt-2.5 md:pt-0">
          <!-- The bar carries this on a phone, where it fits there; a wide window's bar carries the links. -->
          <component
            :is="heading"
            class="text-lg font-semibold tracking-[-0.01em] break-words hyphens-auto md:text-2xl"
            :class="fitsBar(account.name) && 'sr-only md:not-sr-only'"
            data-testid="account-name"
          >
            {{ account.name }}
          </component>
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
        class="mt-1 [--hero-size:3.5rem] lg:[--hero-size:4rem]"
        data-testid="account-balance"
        :amount="account.balance ?? '0'"
        :code="account.currency"
        :scale="scale"
        :locale="amountLocale"
      />
      <DisplayEquivalent
        v-if="account.balance !== null"
        data-testid="account-equivalent"
        :amount="account.balance"
        :currency="account.currency"
      />
      <p v-if="account.balance === null && !amountsHidden()" class="text-sm">
        {{ t('accounts.noBalance') }}
      </p>
    </header>

    <section
      v-if="months.length > 0 && (amountsHidden() || months.some((m) => m.balance !== null))"
      data-testid="account-year"
      class="flex min-w-0 flex-col gap-2"
      :aria-label="t('accounts.year.title')"
    >
      <div v-if="picked" data-testid="account-year-reading" class="flex items-center gap-x-2">
        <AccountYearReading
          :month="picked.month"
          :code="account.currency"
          :scale="scale"
          :opening="opening"
          :closing="picked.balance ?? '0'"
          :change="change"
          :is-now="isNow"
          :blank="blank"
        />
        <MonthSteps
          v-if="at >= 0"
          class="-me-3"
          :at="at"
          :count="months.length"
          :says="spoken ?? ''"
          @read="month = months[$event]!.month"
        />
      </div>
      <ReliefStage
        class="-mx-4 h-[150px] md:h-[200px] lg:h-[220px]"
        :body="body"
        :tint="tint"
        :reading="isNow || at === -1 ? null : at"
        :ends="ends"
        :ticks="ticks"
        :label="t('accounts.year.label')"
        :says="spoken ?? ''"
        @read="month = months[$event]!.month"
      />
    </section>
    <!--
      The year keeps its place while the journal is on its way: under it is what
      the screen is opened for, and it may not move from under the finger. The
      balance stands in for the amounts, which are about as long.
    -->
    <div
      v-else-if="loading && (amountsHidden() || account.balance !== null)"
      data-testid="account-year-loading"
      class="flex min-w-0 flex-col gap-2"
      aria-hidden="true"
    >
      <div class="flex items-center gap-x-2">
        <AccountYearReading
          class="invisible"
          :month="month"
          :code="account.currency"
          :scale="scale"
          :opening="account.balance ?? '0'"
          :closing="account.balance ?? '0'"
          :change="account.balance ?? '0'"
          is-now
          :blank="false"
        />
        <!-- As large as `MonthSteps`. -->
        <div class="-me-3 h-[44px] w-[88px] shrink-0" />
      </div>
      <Skeleton class="h-[150px] w-full rounded-xl md:h-[200px] lg:h-[220px]" />
    </div>
  </div>
</template>
