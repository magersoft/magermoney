<script setup lang="ts">
/**
 * The money on the accounts: how much, more or less than the month before, why,
 * and where it came from over the years (docs/design/direction.md, «Рельеф»).
 *
 * The answers are text and two bars from one zero; the relief stands under
 * them and pushes nothing off the screen. A finger along it, or the arrow keys,
 * reads a month, and everything here is then about that month. It says which,
 * and one tap goes back to now. The headline above is always now.
 *
 * Nothing changes its height while months go by under the finger.
 */
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { ChevronDownIcon } from '@lucide/vue';
import { AmountLockup, currencyFill, type AmountLocale } from '@magermoney/ui';
import { firstDayOf, lastDayOf, type Money } from '@magermoney/domain';
import type { CapitalMonth } from '@/modules/snapshots';
import {
  formatDayAndMonth,
  formatMonth,
  formatMonthOf,
  type DateLocale,
} from '@/shared/dates/format';
import { formatMoney, formatOwnMoney, type MoneyLocale } from '@/shared/money/format';
import {
  ReasonBars,
  ReliefStage,
  niceLimit,
  reliefScale,
  type ReliefBody,
  type ReliefTint,
} from '@/shared/relief';

const { history } = defineProps<{ history: CapitalMonth[] }>();
defineSlots<{ lead: () => unknown; foot: () => unknown }>();
const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);
const dateLocale = computed(() => locale.value as DateLocale);

/** A month known only as a total has no currency and so no currency's colour: bare stone. */
const STONE: ReliefTint = { l: 0.73, c: 0.035, h: 258 };
const GAINED: ReliefTint = { l: 0.62, c: 0.13, h: 168 };
const TAKEN: ReliefTint = { l: 0.62, c: 0.17, h: 25 };
const RATES: ReliefTint = { l: 0.55, c: 0.03, h: 265 };
const tint = (code: string | null): ReliefTint => (code === null ? STONE : currencyFill(code));

const last = computed(() => history.length - 1);
const picked = ref<number | null>(null);
/** Null while the block is about now. */
const reading = computed(() =>
  picked.value === null || picked.value >= last.value ? null : picked.value,
);
/** Undefined only while the months are on their way: then nothing here is drawn. */
const month = computed(() => history[reading.value ?? last.value]!);
const display = computed(() => history.at(-1)?.total?.currency);

/** One order for every month, the largest over all of them on the ground, so no layer changes places from day to day. */
const order = computed(() => {
  const sums = new Map<string, number>();
  for (const m of history)
    m.held?.forEach((h) => sums.set(h.code, (sums.get(h.code) ?? 0) + h.value.amount.toNumber()));
  return [...sums].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([code]) => code);
});

/* Floats from here on, for drawing only (ADR 0001). */
const body = computed<ReliefBody>(() => {
  const months = history.map((m) => ({
    id: m.id,
    state:
      m.total === null
        ? ('gap' as const)
        : m.kind === 'open'
          ? ('open' as const)
          : ('closed' as const),
    layers:
      m.total === null
        ? []
        : m.held
          ? order.value.flatMap((code) => {
              const held = m.held!.find((h) => h.code === code);
              return held ? [{ code, value: held.value.amount.toNumber() }] : [];
            })
          : [{ code: null, value: m.total.amount.toNumber() }],
  }));
  return { months, ...reliefScale(months) };
});
const round = (value: number, signed = false) => {
  const c = display.value!;
  const scale =
    value === 0 || Math.abs(value) >= 10 ? 0 : 3 - Math.ceil(Math.log10(Math.abs(value)));
  return formatMoney(value.toFixed(Math.min(scale, c.scale)), c.code, locale.value as MoneyLocale, {
    kind: c.kind,
    scale: Math.min(scale, c.scale),
    signed,
  });
};
const scale = computed(() => ({
  limit: round(body.value.limit),
  depth: round(-body.value.depth),
}));
const ticks = computed(() =>
  history.flatMap((m, i) =>
    i === 0 || m.month.month === 1 ? [{ month: i, label: String(m.month.year) }] : [],
  ),
);

const monthName = (m: CapitalMonth) => formatMonth(firstDayOf(m.month), dateLocale.value);
const says = computed(() =>
  month.value.total
    ? t('dashboard.capital.monthSays', {
        month: reading.value === null ? t('dashboard.capital.toNow') : monthName(month.value),
        amount: formatOwnMoney(month.value.total.round(), locale.value as MoneyLocale),
      })
    : t('dashboard.capital.monthNone', { month: monthName(month.value) }),
);

const direction = computed(() => {
  const { change } = month.value;
  if (!change || change.round().isZero()) return 'same';
  return change.isNegative() ? 'less' : 'more';
});
const when = computed(() => {
  const m = month.value;
  if (m.against)
    return t('dashboard.capital.sinceMonth', {
      month: formatMonthOf(lastDayOf(m.against), dateLocale.value),
    });
  if (m.kind !== 'open') return t('dashboard.capital.inMonth');
  const before = history[last.value - 1]!;
  return before.takenOn
    ? t('dashboard.capital.sinceDay', { date: formatDayAndMonth(before.takenOn, dateLocale.value) })
    : t('dashboard.capital.sinceMonth', {
        month: formatMonthOf(lastDayOf(before.month), dateLocale.value),
      });
});
const nothing = computed(() => {
  const m = month.value;
  if (m.change) return null;
  if (m.kind === 'gap') return t('dashboard.capital.gap');
  if (!m.total) return t('dashboard.capital.foreign');
  return t('dashboard.capital.first');
});

/** One scale for every month here, so a bar can be compared with the one before it. */
const reasonLimit = computed(() =>
  niceLimit(
    Math.max(
      0,
      ...history.flatMap((m) =>
        (m.parts ? [m.parts.saved, m.parts.rates] : m.change ? [m.change] : []).map((x) =>
          Math.abs(x.amount.toNumber()),
        ),
      ),
    ),
  ),
);
const reasons = computed(() => {
  const { parts, change } = month.value;
  const at = (m: Money) => (reasonLimit.value ? m.amount.toNumber() / reasonLimit.value : 0);
  if (parts)
    return [
      {
        id: 'saved',
        label: t(parts.saved.isNegative() ? 'dashboard.capital.taken' : 'close.result.saved'),
        amount: parts.saved,
        at: at(parts.saved),
        tint: parts.saved.isNegative() ? TAKEN : GAINED,
      },
      {
        id: 'rates',
        label: t('close.result.revaluation'),
        amount: parts.rates,
        at: at(parts.rates),
        tint: RATES,
      },
    ];
  if (!change) return [];
  return [
    {
      id: 'saved',
      label: t('close.result.savedWithRates'),
      amount: change,
      at: at(change),
      tint: RATES,
    },
  ];
});
const amountOf = (id: string) => reasons.value.find((r) => r.id === id)!.amount.round();
const reasonScale = computed(() => ({
  less: round(-reasonLimit.value),
  zero: '0',
  more: round(reasonLimit.value, true),
}));

const opened = ref(false);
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
  const parts = [...(month.value.held ?? [])].sort((a, b) =>
    b.value.amount.comparedTo(a.value.amount),
  );
  const whole = parts.reduce((sum, p) => sum + Math.max(0, p.value.amount.toNumber()), 0);
  return parts.map((p) => {
    const share = whole > 0 ? Math.max(0, p.value.amount.toNumber()) / whole : 0;
    return {
      ...p,
      share,
      percent:
        share > 0 && share < 0.01 ? t('dashboard.capital.under') : percent.value.format(share),
    };
  });
});
const dot = (code: string) => {
  const { l, c, h } = tint(code);
  return { backgroundColor: `oklch(${l} ${c} ${h})` };
};
</script>

<template>
  <section
    data-testid="dash-history"
    class="grid grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-3 lg:grid-cols-[24rem_minmax(0,1fr)] lg:grid-rows-[auto_auto_1fr]"
    :aria-label="t('dashboard.capital.history')"
  >
    <slot name="lead" />

    <template v-if="month">
      <div class="flex min-w-0 flex-col gap-1.5" data-testid="history-reading">
        <div class="flex flex-wrap items-baseline justify-between gap-x-3">
          <h3 class="text-base font-medium" data-testid="history-month">
            {{
              reading === null
                ? t('dashboard.capital.onAccounts')
                : t('dashboard.capital.onAccountsIn', {
                    month: monthName(month).toLocaleLowerCase(locale),
                  })
            }}
          </h3>
          <p class="ms-auto text-lg font-semibold" data-testid="history-total">
            <AmountLockup
              v-if="month.total"
              :amount="month.total.round().toString()"
              :code="month.total.currency.code"
              :scale="month.total.currency.scale"
              :locale="amountLocale"
            />
            <span v-else aria-hidden="true">—</span>
          </p>
        </div>
        <p class="min-h-6 text-base" data-testid="dash-since" :data-direction="direction">
          <template v-if="nothing">
            {{ nothing }}
          </template>
          <template v-else>
            <i18n-t :keypath="`dashboard.capital.${direction}`" tag="span" scope="global">
              <template #amount>
                <AmountLockup
                  class="font-medium"
                  :class="direction === 'more' ? 'text-positive' : 'text-negative'"
                  :amount="month.change!.round().amount.abs().toFixed()"
                  :code="month.change!.currency.code"
                  :scale="month.change!.currency.scale"
                  :locale="amountLocale"
                />
              </template> </i18n-t
            >{{ ' ' }}<span class="text-muted-foreground">{{ when }}</span>
          </template>
        </p>
        <div class="min-h-24">
          <ReasonBars v-if="reasons.length > 0" :reasons="reasons" :scale="reasonScale">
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
          <p v-if="reasons.length === 1" class="mt-2 text-sm text-muted-foreground">
            {{ t('dashboard.capital.unsplit') }}
          </p>
        </div>
      </div>

      <ReliefStage
        :body="body"
        :tint="tint"
        :reading="reading"
        :only="only"
        :scale="scale"
        :ticks="ticks"
        :label="t('dashboard.capital.history')"
        :says="says"
        class="-mx-4 h-[220px] md:mx-0 md:h-[280px] lg:col-start-2 lg:row-span-3 lg:row-start-1 lg:h-[440px]"
        @read="picked = $event"
      >
        <button
          v-if="reading !== null"
          type="button"
          data-testid="history-now"
          class="absolute end-4 top-0 flex h-11 items-start text-sm font-medium text-accent-foreground outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
          @pointerdown.stop
          @pointerup.stop
          @click="picked = null"
        >
          {{ t('dashboard.capital.back') }}
        </button>
      </ReliefStage>

      <div class="flex min-w-0 flex-col lg:col-start-2 lg:row-start-4">
        <button
          type="button"
          class="flex min-h-11 items-center gap-3 rounded-lg text-sm outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
          :aria-expanded="opened"
          data-testid="history-currencies"
          @click="
            opened = !opened;
            if (!opened) chosen = null;
          "
        >
          <span class="font-medium">{{ t('dashboard.capital.byCurrencies') }}</span>
          <span
            v-if="held.length === 0"
            class="min-w-0 flex-1 text-left leading-tight text-muted-foreground"
            >{{ t('dashboard.capital.noSplit') }}</span
          >
          <span v-else class="flex min-w-0 flex-1 items-center gap-x-3 text-muted-foreground">
            <span v-for="h in held.slice(0, 2)" :key="h.code" class="flex items-center gap-1.5">
              <span aria-hidden="true" class="size-2.5 rounded-[3px]" :style="dot(h.code)" />
              {{ h.code }} {{ h.percent }}
            </span>
            <span v-if="held.length > 2">{{
              t('dashboard.capital.rest', { n: held.length - 2 })
            }}</span>
          </span>
          <ChevronDownIcon
            aria-hidden="true"
            class="size-4 shrink-0 text-muted-foreground transition-transform duration-fast motion-reduce:transition-none"
            :class="opened && 'rotate-180'"
          />
        </button>
        <ul v-if="opened" class="flex flex-col lg:grid lg:grid-cols-2 lg:gap-x-8">
          <li v-for="h in held" :key="h.code">
            <button
              type="button"
              :aria-pressed="h.code === only"
              class="grid min-h-11 w-full grid-cols-[4rem_minmax(0,1fr)_auto_3rem] items-center gap-2 rounded-lg px-2 text-sm outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
              :class="h.code === only ? 'bg-foreground/8' : 'hover:bg-surface-sunken'"
              :data-testid="`history-part-${h.code}`"
              @click="chosen = h.code === only ? null : h.code"
            >
              <span class="flex items-center gap-1.5 font-medium">
                <span aria-hidden="true" class="size-2.5 rounded-[3px]" :style="dot(h.code)" />
                {{ h.code }}
              </span>
              <span aria-hidden="true" class="h-2 rounded-[2px] bg-foreground/7">
                <span
                  class="block h-full rounded-[2px]"
                  :style="{ ...dot(h.code), width: `${h.share * 100}%` }"
                />
              </span>
              <AmountLockup
                class="text-right"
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
    </template>

    <div class="min-w-0 lg:col-start-1 lg:row-start-3 lg:mt-3">
      <slot name="foot" />
    </div>
  </section>
</template>
