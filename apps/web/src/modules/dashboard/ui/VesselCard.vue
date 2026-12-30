<script setup lang="ts">
/**
 * How much of the month's plan is free, and why (docs/design/direction.md,
 * «Сосуд»). The figure is the smaller of what the plan leaves and what the
 * accounts have for it, and the day the balances are for stands under it: a
 * number typed by hand is only as good as that day.
 *
 * Without a fact there is the plan, the reason in words and the one thing to
 * do about it. Hidden, everything that depends on an amount is one and the same
 * card (`vesselView`), as tall as the one it takes the place of.
 */
import { computed, ref, type Component } from 'vue';
import { useVesselWords } from './vessel-words';
import { RouterLink, type RouteLocationRaw } from 'vue-router';
import {
  CalendarCheckIcon,
  CheckIcon,
  ChevronRightIcon,
  EyeOffIcon,
  HandCoinsIcon,
  LandmarkIcon,
  OctagonAlertIcon,
  PencilLineIcon,
  RefreshCwIcon,
  TriangleAlertIcon,
} from '@lucide/vue';
import { AmountLockup, HeroAmount, amountsHidden, type AmountLocale } from '@magermoney/ui';
import { daysBetween, firstDayOf, type CloseReminder, type IsoDate } from '@magermoney/domain';
import { OldBalances } from '@/modules/accounts';
import { InflowSheet, useUnsavedInflow } from '@/modules/income';
import { upcomingWords } from '@/modules/snapshots';
import {
  formatMonthName,
  formatNearDay,
  formatNearDayShort,
  type DateLocale,
} from '@/shared/dates/format';
import { wholeLockup } from '@/shared/money/whole';
import type { DashboardModel } from '../application/build-dashboard';
import { vesselView, type VesselProgress, type VesselState } from '../application/vessel';
import HomeAction from './HomeAction.vue';
import VesselFigure from './VesselFigure.vue';

const { model, progress, today, reminder, names, retrying } = defineProps<{
  model: DashboardModel;
  progress: Exclude<VesselProgress, { kind: 'no-plan' }>;
  today: IsoDate;
  /** What the close still waits for, said on the button that opens it. */
  reminder: CloseReminder | null;
  /** The names of accounts, assets and sources, by id. */
  names: ReadonlyMap<string, string>;
  retrying: boolean;
}>();
const emit = defineEmits<{ calendar: []; retry: [] }>();

const { t, locale } = useVesselWords();
const dateLocale = computed(() => locale.value as DateLocale);
const amountLocale = computed(() => locale.value as AmountLocale);

const view = computed(() =>
  vesselView({
    progress,
    period: model.period,
    yearlyDue: model.yearlyDue,
    payUnseen: model.payUnseen,
    today,
    hidden: amountsHidden(),
  }),
);
const title = computed(() =>
  t(`dashboard.vessel.title.${view.value.headline}${view.value.untilToday ? 'Today' : ''}`, {
    date: view.value.until ? formatNearDay(view.value.until, dateLocale.value) : '',
  }),
);

const PILL: Record<VesselState, { icon: Component; tone: string }> = {
  ok: { icon: CheckIcon, tone: 'bg-state-ok text-state-fg' },
  near: { icon: TriangleAlertIcon, tone: 'bg-state-near text-state-fg' },
  tight: { icon: TriangleAlertIcon, tone: 'bg-state-near text-state-fg' },
  over: { icon: OctagonAlertIcon, tone: 'bg-state-over text-state-over-fg' },
  short: { icon: OctagonAlertIcon, tone: 'bg-state-over text-state-over-fg' },
  plan: { icon: PencilLineIcon, tone: 'bg-state-plan text-state-fg' },
  hidden: { icon: EyeOffIcon, tone: 'bg-surface-sunken text-ink' },
};

/** Null under the mask for every reason an amount decides: the view is a fact there. */
const why = computed(() =>
  view.value.kind === 'plan' && progress.kind === 'plan' ? progress.why : null,
);
const omitted = computed(() =>
  why.value && progress.kind === 'plan'
    ? progress.unconvertible.map((item) => item.name).join(', ')
    : '',
);
const named = (ids: readonly string[]) => ids.map((id) => names.get(id) ?? '').join(', ');
/** Written already, and only the server has not got it: asked for again, it would be there twice. */
const inflowUnsaved = useUnsavedInflow();
const whyText = computed(() => {
  const reason = why.value;
  if (!reason) return '';
  const say = (key: string, args: Record<string, unknown> = {}) =>
    t(`dashboard.vessel.why.${key}`, args);
  switch (reason.code) {
    case 'old-balances': {
      const n = model.asOf ? daysBetween(model.asOf, today) : null;
      return n === null ? say('neverWritten') : t('dashboard.vessel.why.oldBalances', { n }, n);
    }
    case 'no-close':
      return progress.kind === 'plan' && progress.upcoming
        ? say('noCloseYet', upcomingWords(progress.upcoming, dateLocale.value))
        : say('noClose');
    case 'late-close':
      return say('lateClose');
    case 'mixed-days':
      return reason.accounts.length
        ? say('mixedDays', { names: named(reason.accounts) })
        : say('chargesToday');
    case 'archived-money':
      return say('archivedMoney', { names: named(reason.accounts) });
    case 'asset-price':
      return say('assetPrice', { names: named(reason.assets) });
    case 'unplaced':
      return say('unplaced', { names: named(reason.accounts) });
    case 'missing-inflow':
      if (inflowUnsaved.value) return say('inflowUnsaved');
      return say(reason.inflows.length ? 'inflowRecorded' : 'missingInflow', {
        names: named(reason.sources),
      });
    case 'more-money':
      if (inflowUnsaved.value) return say('inflowUnsaved');
      return say(reason.inflows.length ? 'moreRecorded' : 'moreMoney');
    case 'no-order':
      return say('noOrder');
    case 'no-rate':
      return say('noRate', { codes: reason.currencies.join(', ') });
    case 'spends-not-loaded':
      return say('spendsNotLoaded');
    default:
      return say('notLoaded');
  }
});
/** Whatever holds the fact back, a month that cannot be closed yet has its day. Once: `no-close` has it in its own words. */
const opens = computed(() =>
  why.value && why.value.code !== 'no-close' && progress.kind === 'plan' && progress.upcoming
    ? t('close.opens', upcomingWords(progress.upcoming, dateLocale.value))
    : '',
);

/** The sheet for money that arrived; the source is known when it is its pay day that has passed. */
const inflowOpen = ref(false);
/** «Free» may hold a pay nobody has recorded: said right under it, and nothing is called «on plan». */
const unrecorded = computed(() => {
  const { payToday, payEarly } = view.value;
  if (payToday.length) return { key: 'payToday', source: payToday[0], day: undefined };
  const early = payEarly[0];
  return early ? { key: 'payEarly', source: early.source, day: early.on } : null;
});
const askPay = computed(() => (inflowUnsaved.value ? null : unrecorded.value));
/** Its place is kept while it is not known, so that on most days nothing moves when it is. */
const pill = computed(() => (view.value.state === 'ok' ? view.value.pay : 'known'));
const inflowSource = computed(() =>
  why.value?.code === 'missing-inflow' ? why.value.sources[0] : unrecorded.value?.source,
);

/** Whose balances the card waits for; the old ones are found by the list itself. */
const toUpdate = computed(() => {
  const reason = why.value;
  if (reason?.code === 'old-balances') return undefined;
  if (reason?.code === 'mixed-days' || reason?.code === 'unplaced') return reason.accounts;
  return view.value.uneven;
});

const month = computed(() =>
  progress.closable ? formatMonthName(firstDayOf(progress.closable), dateLocale.value) : '',
);
interface Action {
  icon: Component;
  label: string;
  sub?: string;
  to?: RouteLocationRaw;
  press?: () => void;
}
const action = computed<Action | null>(() => {
  const reason = why.value;
  if (!reason) return null;
  const label = (key: string, args: Record<string, unknown> = {}) =>
    t(`dashboard.vessel.do.${key}`, args);
  switch (reason.code) {
    case 'no-close':
    case 'late-close':
      return progress.closable
        ? {
            icon: CalendarCheckIcon,
            label: label('close', { month: month.value }),
            to: { name: 'close-month' },
            ...(reminder?.state === 'waiting'
              ? { sub: label('waiting', { names: reminder.pending.join(', ') }) }
              : {}),
          }
        : null;
    case 'archived-money': {
      const [id, ...others] = reason.accounts;
      return {
        icon: LandmarkIcon,
        label: label('account'),
        to: id && !others.length ? { name: 'account', params: { id } } : { name: 'accounts' },
      };
    }
    case 'asset-price':
      return {
        icon: PencilLineIcon,
        label: label('price'),
        to: { name: 'asset-edit', params: { id: reason.assets[0] } },
      };
    case 'missing-inflow':
    case 'more-money':
      if (inflowUnsaved.value) return null;
      if (reason.inflows.length)
        return {
          icon: HandCoinsIcon,
          label: label('inflows'),
          to: model.inflowSource
            ? { name: 'income-source', params: { id: model.inflowSource } }
            : { name: 'plan', query: { tab: 'income' } },
        };
      return {
        icon: HandCoinsIcon,
        label: label('inflow'),
        press: () => (inflowOpen.value = true),
      };
    case 'no-rate':
      return { icon: RefreshCwIcon, label: label('rates'), to: { name: 'rates' } };
    case 'not-loaded':
    case 'spends-not-loaded':
      return {
        icon: RefreshCwIcon,
        label: t('dashboard.error.retry'),
        press: () => emit('retry'),
      };
    default:
      return null;
  }
});
const paceKey = computed(() => {
  const { pace, paceOn } = view.value;
  const dated = paceOn && pace && ['less', 'more', 'even'].includes(pace.kind);
  return pace && `${pace.kind}${dated ? 'On' : ''}`;
});
const paceAmount = computed(() => {
  const pace = view.value.pace;
  return pace && 'amount' in pace ? pace.amount : null;
});
</script>

<template>
  <section
    class="vessel-card flex min-w-0 flex-col rounded-2xl p-4 shadow-card"
    data-testid="dash-vessel"
    :data-state="view.state"
    :data-reason="why?.code"
  >
    <!-- Beside each other where both fit in a line; the state goes under the name where they do not. -->
    <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
      <h2 class="text-base font-medium">
        {{ title }}
      </h2>
      <span
        v-if="pill !== 'missing'"
        class="flex items-center gap-1.5 rounded-full py-1 ps-2 pe-3 text-xs font-medium"
        :class="[PILL[view.state].tone, pill === 'unseen' && 'invisible']"
        data-testid="vessel-state"
      >
        <component :is="PILL[view.state].icon" aria-hidden="true" class="size-4 shrink-0" />
        {{ t(`dashboard.vessel.state.${view.state}`) }}
      </span>
    </div>
    <HeroAmount
      inline
      class="mt-0.5 [--hero-size:2.5rem]"
      data-testid="vessel-headline"
      :amount="view.amount.round().toString()"
      :code="view.amount.currency.code"
      :scale="view.amount.currency.scale"
      :locale="amountLocale"
    />
    <!-- Next to the figure it takes back, before anything else is read. -->
    <template v-if="askPay">
      <p class="text-sm text-ink" data-testid="vessel-pay-today" :data-pay="askPay.key">
        {{ t(`dashboard.vessel.${askPay.key}.${view.headline === 'free' ? 'free' : 'gone'}`) }}
      </p>
      <HomeAction
        class="my-2"
        data-testid="vessel-pay-action"
        :icon="HandCoinsIcon"
        :label="t('dashboard.vessel.do.inflow')"
        @click="inflowOpen = true"
      />
    </template>
    <p
      class="text-sm"
      :class="why ? 'text-ink' : 'text-muted-foreground'"
      data-testid="vessel-as-of"
    >
      <template v-if="why">
        {{ whyText }}
      </template>
      <template v-else-if="model.asOf">
        {{ t('dashboard.vessel.asOf', { date: formatNearDay(model.asOf, dateLocale) }) }}
      </template>
      <template v-else>
        {{ t('dashboard.vessel.asOfUnknown') }}
      </template>
    </p>

    <p
      v-if="omitted"
      class="text-sm text-muted-foreground wrap-anywhere"
      data-testid="vessel-omitted"
    >
      {{ t('dashboard.unconvertible', { codes: omitted }) }}
    </p>
    <p v-if="opens" class="text-sm text-muted-foreground" data-testid="vessel-opens">
      {{ opens }}
    </p>

    <p v-if="view.dueToday" class="text-sm text-muted-foreground" data-testid="vessel-due-today">
      {{ t('dashboard.vessel.dueToday') }}
    </p>

    <!--
      Beside its reason, and so above the pill of the tabs on the smallest phone.
      Always mounted: the first balance of a round may settle the reason, and the
      sheet must not go with it.
    -->
    <OldBalances :ids="toUpdate">
      <template #default="{ open }">
        <button
          v-if="!why"
          type="button"
          class="-mx-2 flex min-h-11 items-center gap-1.5 rounded-lg px-2 py-1 text-start text-sm outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
          aria-haspopup="dialog"
          data-testid="vessel-uneven"
          @click="open"
        >
          <span class="min-w-0 break-words">{{
            t('dashboard.vessel.uneven', { names: named(view.uneven) })
          }}</span>
          <ChevronRightIcon aria-hidden="true" class="size-3.5 shrink-0" />
        </button>
        <HomeAction
          v-else
          class="mt-2"
          data-testid="vessel-action"
          :icon="RefreshCwIcon"
          :label="t('dashboard.vessel.do.balances')"
          :sub="
            why.code === 'old-balances' && progress.closable
              ? t('dashboard.vessel.do.thenClose', { month })
              : undefined
          "
          @click="open"
        />
      </template>
    </OldBalances>
    <HomeAction
      v-if="action"
      class="mt-2"
      data-testid="vessel-action"
      :icon="action.icon"
      :label="action.label"
      :sub="action.sub"
      :to="action.to"
      :pending="!!why?.code.endsWith('not-loaded') && retrying"
      :pending-label="t('readState.retrying')"
      @click="action.press?.()"
    />

    <VesselFigure class="mt-2" :view="view" @charges="$emit('calendar')" />

    <div v-if="view.period" class="mt-3 flex flex-col gap-2" data-testid="vessel-period">
      <div class="flex items-center gap-2.5 text-xs text-muted-foreground">
        <span class="whitespace-nowrap">{{
          formatNearDayShort(view.period.from, dateLocale)
        }}</span>
        <span aria-hidden="true" class="relative h-2 min-w-4 flex-1 rounded-full bg-surface-sunken">
          <span
            class="absolute inset-y-0 start-0 rounded-full bg-muted-foreground"
            :style="{ width: `${(view.period.passed / view.period.days) * 100}%` }"
          />
          <span
            class="vessel-now absolute top-1/2 size-3.5 -translate-1/2 rounded-full bg-ink"
            :style="{ left: `${(view.period.passed / view.period.days) * 100}%` }"
          />
        </span>
        <span class="whitespace-nowrap">{{ formatNearDayShort(view.period.to, dateLocale) }}</span>
      </div>
      <!-- Two lines are kept, so the words of another state move nothing below. -->
      <p class="min-h-[2.625rem] text-sm" data-testid="vessel-pace" :data-pace="view.pace?.kind">
        <span :class="view.pace?.kind === 'cash' ? 'sr-only' : 'font-medium'">{{
          view.period.passed > 0
            ? t('dashboard.vessel.day', { n: view.period.passed, days: view.period.days })
            : t('dashboard.vessel.ahead', { n: view.period.days }, view.period.days)
        }}</span>
        {{ ' ' }}
        <i18n-t v-if="paceKey" :keypath="`dashboard.vessel.pace.${paceKey}`" scope="global">
          <template #amount>
            <AmountLockup
              v-if="paceAmount"
              class="whitespace-nowrap"
              v-bind="wholeLockup(paceAmount)"
              :locale="amountLocale"
            />
          </template>
          <template #date>
            {{ view.paceOn ? formatNearDay(view.paceOn, dateLocale) : '' }}
          </template>
        </i18n-t>
      </p>
      <p v-if="view.yearly" class="text-sm text-muted-foreground" data-testid="vessel-yearly">
        <i18n-t keypath="dashboard.vessel.yearly" scope="global">
          <template #amount>
            <AmountLockup
              class="whitespace-nowrap text-ink"
              v-bind="wholeLockup(view.yearly)"
              :locale="amountLocale"
            />
          </template>
        </i18n-t>
      </p>
      <RouterLink
        v-if="view.usual"
        :to="{ name: 'plan' }"
        class="-mx-2 -mb-2 flex min-h-11 items-center gap-1.5 rounded-lg px-2 py-1 text-sm text-muted-foreground outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
        data-testid="vessel-usual"
      >
        <i18n-t tag="span" class="min-w-0" keypath="dashboard.vessel.usual" scope="global">
          <template #amount>
            <AmountLockup
              class="whitespace-nowrap text-ink"
              v-bind="wholeLockup(view.usual)"
              :locale="amountLocale"
            />
          </template>
          <template #from>
            {{ formatNearDay(view.period.from, dateLocale) }}
          </template>
          <template #to>
            {{ formatNearDay(view.period.to, dateLocale) }}
          </template>
        </i18n-t>
        <ChevronRightIcon aria-hidden="true" class="size-3.5 shrink-0" />
      </RouterLink>
    </div>

    <InflowSheet
      v-if="why?.code === 'missing-inflow' || why?.code === 'more-money' || askPay || inflowOpen"
      v-model:open="inflowOpen"
      :held="t(`dashboard.vessel.held.${unrecorded?.key === 'payEarly' ? 'early' : 'any'}`)"
      v-bind="{
        ...(inflowSource ? { sourceId: inflowSource } : {}),
        ...(unrecorded?.day ? { day: unrecorded.day } : {}),
      }"
    />
  </section>
</template>

<style scoped>
.vessel-card {
  background: var(--mm-card-lit);
}
.vessel-now {
  box-shadow: 0 0 0 3px var(--mm-surface);
}
</style>
