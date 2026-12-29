<script setup lang="ts">
/**
 * The money on the accounts in Итоги: how much there was at the end of a month,
 * more or less than the month before, why, and where it came from over the
 * years (docs/design/direction.md, «Рельеф»). Beside the year above it, which
 * says how much was put aside, this says how much there is.
 *
 * The answers are text and two bars from one zero; the relief stands under
 * them. A finger along it, or the arrow keys, reads a month, and everything
 * here is then about that month. It says which, and one tap goes back to now.
 *
 * Nothing changes its height while months go by under the finger.
 */
import { computed, ref, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';
import { useEventListener } from '@vueuse/core';
import { ChevronDownIcon, ChevronRightIcon } from '@lucide/vue';
import { AmountLockup, amountsHidden, hiddenAmountLabel, type AmountLocale } from '@magermoney/ui';
import { firstDayOf, lastDayOf, type Money } from '@magermoney/domain';
import { capitalTint, useCapitalRelief, type CapitalMonth } from '@/modules/snapshots';
import {
  formatDayAndMonth,
  formatMonth,
  formatMonthOf,
  type DateLocale,
} from '@/shared/dates/format';
import { formatOwnMoney, type MoneyLocale } from '@/shared/money/format';
import { wholePercents } from '@/shared/money/shares';
import { MonthSteps, ReasonBars, ReliefStage } from '@/shared/relief';

const { history, sought } = defineProps<{
  history: CapitalMonth[];
  /** A link was about this block, and not about the year over it. */
  sought?: boolean;
}>();
const emit = defineEmits<{ arrived: [] }>();
const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);
const dateLocale = computed(() => locale.value as DateLocale);

const last = computed(() => history.length - 1);
const picked = ref<number | null>(null);
/** Null while the block is about now. */
const reading = computed(() =>
  picked.value === null || picked.value >= last.value ? null : picked.value,
);
/** Undefined only while the months are on their way: then nothing here is drawn. */
const month = computed(() => history[reading.value ?? last.value]!);
const relief = useCapitalRelief(
  () => history,
  () => history.at(-1)?.total?.currency ?? null,
);
const { order, body, ends, ticks } = relief;

const monthName = (m: CapitalMonth) => formatMonth(firstDayOf(m.month), dateLocale.value);
/** More or less is an amount too: hidden, every change is told in the same words. */
const direction = computed(() => {
  if (amountsHidden()) return 'hidden';
  const { change } = month.value;
  if (!change || change.round().isZero()) return 'same';
  return change.isNegative() ? 'less' : 'more';
});
const TONE = { more: 'text-positive', less: 'text-negative', same: '', hidden: '' };
const when = computed(() => {
  const before = month.value.against;
  if (!before) return '';
  return before.takenOn
    ? t('dashboard.capital.sinceDay', { date: formatDayAndMonth(before.takenOn, dateLocale.value) })
    : t('dashboard.capital.sinceMonth', {
        month: formatMonthOf(lastDayOf(before.month), dateLocale.value),
      });
});
const nothing = computed(() => {
  const m = month.value;
  if (m.change) return null;
  if (m.kind === 'gap') return t('results.capital.gap');
  if (!m.total) return t('results.capital.foreign');
  const before = history
    .slice(0, reading.value ?? last.value)
    .findLast((earlier) => earlier.kind !== 'gap');
  /* There is a month before it, only not in this currency. */
  if (before)
    return t('results.capital.incomparable', {
      month: monthName(before).toLocaleLowerCase(locale.value),
      code: m.total.currency.code,
    });
  return t('results.capital.first');
});

/** The month being read has a screen of its own; now, and a month nobody recorded, have none. */
const opens = computed(() =>
  reading.value === null || month.value.kind === 'gap' ? null : `/results/${month.value.id}`,
);

/** After the last word. Where the change is one line it takes no width, so it never makes two of it. */
const CHEVRON =
  'ms-0.5 inline size-4 align-[-3px] text-muted-foreground min-[26rem]:absolute min-[26rem]:mt-1';

const stage = useTemplateRef<InstanceType<typeof ReliefStage>>('stage');
/** The button is gone with the month it was for, so the focus goes to what reads the months. */
function backToNow() {
  picked.value = null;
  stage.value?.focus();
}
/** The month whole: its name, how much there was and what it did, for the slider and after a step. */
const says = computed(() => {
  const m = month.value;
  if (!m.total) return t('results.capital.monthNone', { month: monthName(m), why: nothing.value });
  if (amountsHidden())
    return t('results.capital.monthNone', { month: monthName(m), why: hiddenAmountLabel() });
  const own = (amount: Money) =>
    formatOwnMoney(amount, locale.value as MoneyLocale, { spoken: true });
  return t('results.capital.monthSays', {
    month: reading.value === null ? t('results.capital.toNow') : monthName(m),
    amount: own(m.total.round()),
    change:
      nothing.value ??
      `${t(`results.capital.${direction.value}`, { amount: own(m.change!.round().multiply(m.change!.isNegative() ? -1 : 1)) })} ${when.value}`,
  });
});

const why = computed(() => relief.why(month.value.parts));
const amountOf = (id: string) => why.value!.reasons.find((r) => r.id === id)!.amount.round();
/**
 * Home leads here past the year and its months, and this comes after them, when
 * its own answer does: so it brings itself into view, once. Gone back to, the
 * screen opens where it was left.
 */
const heading = useTemplateRef<HTMLElement>('heading');
watch(
  heading,
  (el) => {
    if (!el || !sought) return;
    el.closest('section')!.scrollIntoView({ block: 'start' });
    el.focus({ preventScroll: true });
    emit('arrived');
  },
  { flush: 'post', immediate: true },
);

/** With nothing on record and nothing on the accounts there is nothing to draw and nothing to say, unless that is hidden. */
const hasMoney = computed(() => amountsHidden() || body.value.limit > 0 || body.value.depth > 0);
/** Room for two reasons is kept only where some month has two, and then for every month. */
const hasParts = computed(() => history.some((m) => m.parts !== null));
/** Some months are known only as a total, and stand in a colour of their own. */
const hasWhole = computed(() => history.some((m) => m.total !== null && m.held === null));
const opened = ref(false);
/* Goes with the block, like the stage's own (`ReliefStage`). */
useEventListener(useTemplateRef<HTMLElement>('legend'), 'click', () => {
  opened.value = !opened.value;
  if (!opened.value) chosen.value = null;
});
const chosen = ref<string | null>(null);
const only = computed(() =>
  chosen.value && order.value.includes(chosen.value) ? chosen.value : null,
);
const percent = computed(
  () =>
    new Intl.NumberFormat(locale.value === 'ru' ? 'ru-RU' : 'en-US', {
      style: 'percent',
      maximumFractionDigits: 0,
    }),
);
const held = computed(() => {
  /* The largest first; hidden, the order and the shares would tell the amounts, so it is every currency by name. */
  if (amountsHidden())
    return (month.value.codes ?? []).map((code) => ({
      code,
      value: month.value.total!,
      share: 0,
      percent: '',
    }));
  const parts = [...(month.value.held ?? [])].sort((a, b) =>
    b.value.amount.comparedTo(a.value.amount),
  );
  const whole = parts.reduce((sum, p) => sum + Math.max(0, p.value.amount.toNumber()), 0);
  const shares = parts.map((p) => (whole > 0 ? Math.max(0, p.value.amount.toNumber()) / whole : 0));
  /* As on Home, or the same money would be two numbers. */
  const said = wholePercents(shares);
  return parts.map((p, i) => {
    const share = shares[i]!;
    const per = said[i]!;
    return {
      ...p,
      share,
      /* A debt is no part of what there is, so it has a name in place of a share. */
      percent: p.value.isNegative()
        ? t('dashboard.capital.debt')
        : per === 'under'
          ? t('dashboard.capital.under')
          : percent.value.format(per / 100),
    };
  });
});
const dot = (code: string | null) => {
  const { l, c, h } = capitalTint(code);
  return { backgroundColor: `oklch(${l} ${c} ${h})` };
};
</script>

<template>
  <section
    v-if="month && hasMoney"
    id="years"
    data-testid="capital-history"
    class="mt-3 grid scroll-mt-20 grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-3 lg:grid-cols-[24rem_minmax(0,1fr)] lg:grid-rows-[auto_auto_1fr]"
    aria-labelledby="capital-history-title"
  >
    <h2
      id="capital-history-title"
      ref="heading"
      tabindex="-1"
      class="text-base font-medium outline-none lg:col-span-2"
    >
      {{ t('results.capital.title') }}
    </h2>
    <!-- On a phone the change is two lines, the amount and since when, however long the amount is: so
           neither another month nor hiding the amounts moves what is below. -->
    <div
      class="flex min-w-0 flex-col gap-1"
      :class="hasParts ? 'min-h-49 min-[26rem]:min-h-45' : 'min-h-35 min-[26rem]:min-h-28'"
      data-testid="history-reading"
    >
      <div class="flex min-h-11 items-center justify-between gap-x-2">
        <div class="min-w-0">
          <h3 class="text-sm leading-5" data-testid="history-month">
            {{
              reading === null
                ? t('results.capital.onAccounts')
                : t('results.capital.onAccountsIn', {
                    month: monthName(month).toLocaleLowerCase(locale),
                  })
            }}
          </h3>
          <p
            v-if="month.total"
            class="h-6 text-lg leading-6 font-semibold"
            data-testid="history-total"
          >
            <AmountLockup
              :amount="month.total.round().toString()"
              :code="month.total.currency.code"
              :scale="month.total.currency.scale"
              :locale="amountLocale"
            />
          </p>
        </div>
        <MonthSteps
          v-if="history.length > 1"
          class="-me-3"
          :at="reading ?? last"
          :count="history.length"
          :says="says"
          @read="picked = $event"
        />
      </div>
      <!-- 44 px for the finger, out of the room above and below it: the line stands where it stood. -->
      <component
        :is="opens ? RouterLink : 'div'"
        v-bind="opens ? { to: opens, 'data-testid': 'history-open' } : {}"
        class="relative w-fit max-w-full rounded-lg"
        :class="
          opens &&
          'min-h-11 outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring min-[26rem]:-mt-1 min-[26rem]:-mb-4 min-[26rem]:pt-1'
        "
      >
        <p class="min-h-6 text-base" data-testid="history-since" :data-direction="direction">
          <template v-if="nothing">
            {{ nothing }}<ChevronRightIcon v-if="opens" aria-hidden="true" :class="CHEVRON" />
          </template>
          <template v-else>
            <i18n-t :keypath="`results.capital.${direction}`" tag="span" scope="global">
              <template #amount>
                <AmountLockup
                  class="leading-none font-medium"
                  :class="TONE[direction]"
                  :amount="month.change!.round().amount.abs().toFixed()"
                  :code="month.change!.currency.code"
                  :scale="month.change!.currency.scale"
                  :locale="amountLocale"
                />
              </template> </i18n-t
            ><span class="block text-muted-foreground min-[26rem]:inline"
              >{{ ` ${when}` }}<ChevronRightIcon v-if="opens" aria-hidden="true" :class="CHEVRON"
            /></span>
          </template>
        </p>
        <span v-if="opens" class="sr-only">. {{ t('results.capital.openMonth') }}</span>
      </component>
      <ReasonBars v-if="why" class="mt-1" :reasons="why.reasons" :scale="why.scale">
        <template #amount="{ id }">
          <AmountLockup
            variant="change"
            :amount="amountOf(id).toString()"
            :code="amountOf(id).currency.code"
            :scale="amountOf(id).currency.scale"
            :locale="amountLocale"
          />
        </template>
      </ReasonBars>
      <p
        v-else-if="month.change"
        class="text-sm text-balance text-muted-foreground"
        data-testid="history-unsplit-why"
      >
        {{ t('results.capital.unsplit') }}
      </p>
    </div>

    <ReliefStage
      ref="stage"
      :body="body"
      :tint="capitalTint"
      :reading="reading"
      :only="only"
      :ends="ends"
      :ticks="ticks"
      :label="t('results.capital.title')"
      :says="says"
      class="-mx-4 h-[180px] md:h-[280px] lg:col-start-2 lg:row-span-2 lg:row-start-2 lg:mx-0 lg:h-[360px]"
      @read="picked = $event"
    >
      <button
        v-if="reading !== null"
        type="button"
        data-testid="history-now"
        class="absolute end-4 top-0 flex h-11 items-start text-sm font-medium text-accent-foreground outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
        @pointerdown.stop
        @pointerup.stop
        @click="backToNow"
      >
        {{ t('results.capital.back') }}
      </button>
    </ReliefStage>

    <div class="@container flex min-w-0 flex-col lg:col-start-1 lg:row-start-3">
      <!-- The key to the one colour that is not a currency's. -->
      <p
        v-if="hasWhole"
        class="flex min-h-6 items-center gap-2 text-sm text-muted-foreground"
        data-testid="history-whole"
      >
        <span aria-hidden="true" class="size-2.5 shrink-0 rounded-[3px]" :style="dot(null)" />
        {{ t('results.capital.noSplit') }}
      </p>
      <p
        v-if="held.length === 0"
        class="flex min-h-11 items-center text-sm text-muted-foreground"
        data-testid="history-unsplit"
      >
        {{ month.total ? t('results.capital.noCurrencies') : '' }}
      </p>
      <button
        v-else
        ref="legend"
        type="button"
        class="flex min-h-11 items-center gap-3 rounded-lg text-sm outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
        :aria-expanded="opened"
        data-testid="history-currencies"
      >
        <span
          class="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 whitespace-nowrap text-muted-foreground"
        >
          <span class="font-medium text-foreground">{{ t('results.capital.byCurrencies') }}</span>
          <span v-for="h in held.slice(0, 2)" :key="h.code" class="flex items-center gap-1.5">
            <span aria-hidden="true" class="size-2.5 rounded-[3px]" :style="dot(h.code)" />
            {{ h.code }}
            <!-- Where they do not fit, the shares are in the list this opens. -->
            <span class="hidden @[20rem]:inline">{{ h.percent }}</span>
          </span>
          <span v-if="held.length > 2">{{
            t('results.capital.rest', { n: held.length - 2 })
          }}</span>
        </span>
        <ChevronDownIcon
          aria-hidden="true"
          class="size-4 shrink-0 text-muted-foreground transition-transform duration-fast motion-reduce:transition-none"
          :class="opened && 'rotate-180'"
        />
      </button>
      <ul v-if="opened && held.length > 0" class="@container flex flex-col">
        <li v-for="h in held" :key="h.code">
          <button
            type="button"
            :aria-pressed="h.code === only"
            class="flex min-h-11 w-full flex-wrap items-center gap-2 rounded-lg px-2 text-sm outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring @[16rem]:grid @[16rem]:grid-cols-[4rem_minmax(0,1fr)_auto_3rem]"
            :class="h.code === only ? 'bg-foreground/8' : 'hover:bg-surface-sunken'"
            :data-testid="`history-part-${h.code}`"
            @click="chosen = h.code === only ? null : h.code"
          >
            <span class="flex items-center gap-1.5 font-medium">
              <span aria-hidden="true" class="size-2.5 rounded-[3px]" :style="dot(h.code)" />
              {{ h.code }}
            </span>
            <span
              aria-hidden="true"
              class="hidden h-2 rounded-[2px] bg-foreground/7 @[16rem]:block"
            >
              <span
                class="block h-full rounded-[2px]"
                :style="{ ...dot(h.code), width: `${h.share * 100}%` }"
              />
            </span>
            <AmountLockup
              class="ms-auto text-right"
              :amount="h.value.round().toString()"
              :code="h.value.currency.code"
              :scale="h.value.currency.scale"
              :locale="amountLocale"
            />
            <span class="text-right text-muted-foreground tabular-nums">{{ h.percent }}</span>
          </button>
        </li>
      </ul>
    </div>
  </section>
</template>
