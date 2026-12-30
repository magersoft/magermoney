<script setup lang="ts">
/**
 * One month, read the way the owner's sheet reads it: what there was, what was
 * put aside, what the rates did, and what there is now. The capital card is
 * laid out as the sum it is — `then + Saved + Revaluation = now`, the identity
 * the month result obeys to the last digit (spec §3) — so the reader can check
 * the month with their eyes, and the total sits in a well of its own at the
 * foot of it instead of under a rule.
 *
 * Balances are ink; Saved and Revaluation are changes and carry their sign and
 * tone (direction.md). The money that came and went has a card of its own,
 * with Outflows set right beside the plan they are measured against.
 *
 * On the cut-over month there is no Revaluation to show: the month before it
 * came from the sheet as totals only. Its line is replaced by the reason, and
 * Saved says that the rates are inside it.
 *
 * A month from the sheet keeps only its USD, EUR and RUB totals; in any other
 * display currency it has no capital to show, and it says so instead of
 * blaming the month before.
 *
 * Shared by the close's second step (a preview) and the month's own screen,
 * so the two can never describe one month differently.
 */
import { computed } from 'vue';
import { useHistoryWords } from './history-words';
import { daysBetween, type Money, type MonthResult } from '@magermoney/domain';
import { AmountLockup, amountsHidden, type AmountLocale } from '@magermoney/ui';
import { formatDayAndMonth, type DateLocale } from '@/shared/dates/format';
import { useCapitalHistory, useCapitalRelief } from '@/modules/snapshots';
import { ReasonBars } from '@/shared/relief';
import OutflowsAmount from './OutflowsAmount.vue';

const props = withDefaults(
  defineProps<{
    /** Nested under the step title in the close, directly under the month on its own page. */
    heading?: 'h2' | 'h3';
    result: MonthResult;
    /** The capital of the month before, in the display currency. */
    before: Money | null;
    /** What "then" was: «На 11 ноября». */
    beforeLabel: string;
    /** What "now" is: «Сейчас» before a close, the day of the close after it. */
    afterLabel: string;
    unpricedAccounts?: readonly string[];
    unpricedInflows?: readonly string[];
    /** Accounts archived with money on them during the month: that money is in the outflows. */
    leftAccounts?: readonly string[];
    /** The display currency, to say which one a month from the sheet cannot be shown in. */
    displayCode?: string;
    /** The month was closed a moment ago: its two bars come out of zero. */
    arrive?: boolean;
    /** Read beside Home, whose «gone» is worked out another way: says how. */
    besideHome?: boolean;
    /** Prefix of the figures' test ids. */
    testPrefix?: string;
  }>(),
  {
    unpricedAccounts: () => [],
    unpricedInflows: () => [],
    leftAccounts: () => [],
    displayCode: '',
    arrive: false,
    besideHome: false,
    testPrefix: 'close',
    heading: 'h3',
  },
);

const { t, locale } = useHistoryWords();
const amountLocale = computed(() => locale.value as AmountLocale);
const dateLocale = computed(() => locale.value as DateLocale);

const lockup = (m: Money) => ({
  amount: m.amount.toFixed(),
  code: m.currency.code,
  scale: m.currency.scale,
  locale: amountLocale.value,
});

const r = computed(() => props.result);
/** A month after another one: the sum can be written out. The first month is only its capital. */
const compared = computed(() => props.before !== null && r.value.saved !== null);
/** Saved is a plain capital change with the rate moves inside: a month from the sheet, or the cut-over. */
const withRates = computed(() => r.value.includesRevaluation && r.value.saved !== null);
/** The first month closed in the app: the only one that could have had a rates line and has none. */
const cutOver = computed(() => r.value.kind === 'closed' && withRates.value);
/** Days the money came and went over, both ends included. */
const days = computed(() =>
  r.value.window ? daysBetween(r.value.window.from, r.value.window.to) + 1 : null,
);
const length = computed(() =>
  days.value === null ? '' : t('close.result.days', { n: days.value }, days.value),
);
/*
 * A close comes when the money does, so a month here can be six weeks long
 * while the plan is always one month (ADR 0019 freezes it as it is). When the
 * two are not alike the plan says so itself, or the reader sees an overspend.
 */
const planLabel = computed(() =>
  days.value !== null && (days.value > 35 || days.value < 26)
    ? t('close.result.planOther', { days: length.value })
    : t('close.result.plan'),
);
const window = computed(() =>
  r.value.window
    ? t('close.result.window', {
        from: formatDayAndMonth(r.value.window.from, dateLocale.value),
        to: formatDayAndMonth(r.value.window.to, dateLocale.value),
        days: length.value,
      })
    : null,
);

/* The scale is the one Home has, so a bar here is as long as it was there. */
const { history } = useCapitalHistory();
const relief = useCapitalRelief(
  () => history.value ?? [],
  () => r.value.saved?.currency ?? null,
  () => r.value,
);
const why = computed(() => {
  const { saved, revaluation } = r.value;
  return relief.why(saved && revaluation ? { saved, rates: revaluation } : null);
});
const reasonAmount = (name: string) => why.value!.reasons.find((x) => x.id === name)!.amount;
const REASON_IDS: Record<string, string> = { saved: 'saved', rates: 'revaluation' };
const id = (name: string) => `${props.testPrefix}-${name}`;
</script>

<template>
  <div class="@container">
    <div class="flex flex-col gap-5 @4xl:grid @4xl:grid-cols-2 @4xl:items-start @4xl:gap-8">
      <section class="flex flex-col gap-2" :aria-labelledby="id('capital-title')">
        <component :is="heading" :id="id('capital-title')" class="text-base font-medium">
          {{ t('close.result.capital') }}
        </component>
        <div class="flex flex-col gap-1 rounded-xl bg-surface p-2 shadow-card">
          <dl class="flex flex-col">
            <template v-if="compared && before">
              <div class="flex min-h-11 flex-wrap items-baseline justify-between gap-x-3 px-2 py-2">
                <dt class="text-sm text-muted-foreground">
                  {{ beforeLabel }}
                </dt>
                <dd class="ms-auto" :data-testid="id('then')">
                  <AmountLockup v-bind="lockup(before)" class="text-base text-ink" />
                </dd>
              </div>
            </template>
          </dl>
          <ReasonBars
            v-if="compared && why"
            class="px-2 pt-1 pb-2"
            :reasons="why.reasons"
            :scale="why.scale"
            :arrive="arrive"
          >
            <template #amount="{ id: name }">
              <span :data-testid="id(REASON_IDS[name]!)">
                <AmountLockup
                  v-bind="lockup(reasonAmount(name))"
                  variant="change"
                  class="text-base"
                />
              </span>
            </template>
          </ReasonBars>
          <!-- One amount that is both reasons at once: a bar of it would show nothing it does not say. -->
          <dl v-else-if="compared">
            <div class="flex min-h-11 flex-wrap items-baseline justify-between gap-x-3 px-2 py-2">
              <dt class="text-sm text-ink">
                {{ t('close.result.savedWithRates') }}
              </dt>
              <dd class="ms-auto" :data-testid="id('saved')">
                <AmountLockup v-bind="lockup(result.saved!)" variant="change" class="text-base" />
              </dd>
            </div>
          </dl>
          <dl v-if="result.capital">
            <div
              class="mt-1 flex min-h-14 flex-wrap items-baseline justify-between gap-x-3 rounded-lg bg-surface-sunken px-3 py-3"
            >
              <dt class="text-sm font-medium text-ink">
                {{ afterLabel }}
              </dt>
              <dd class="ms-auto" :data-testid="id('now')">
                <AmountLockup
                  v-bind="lockup(result.capital)"
                  class="text-[22px] leading-6 tracking-[-0.01em] text-ink"
                />
              </dd>
            </div>
          </dl>
          <p
            v-if="cutOver"
            class="px-2 pt-1 pb-1 text-xs text-muted-foreground"
            :data-testid="id('no-revaluation')"
          >
            {{ t('breakdown.noRevaluation') }}
          </p>
          <p
            v-else-if="result.kind === 'legacy' && result.capital === null"
            class="px-2 pt-2 pb-1 text-sm text-ink"
            :data-testid="id('legacy-not-convertible')"
          >
            {{ t('breakdown.legacyNotConvertible', { code: displayCode }) }}
          </p>
          <p
            v-else-if="result.notConvertible"
            class="px-2 pt-1 pb-1 text-xs text-muted-foreground"
            :data-testid="id('not-convertible')"
          >
            {{ t('breakdown.notConvertible') }}
          </p>
          <p
            v-else-if="before === null"
            class="px-2 pt-1 pb-1 text-xs text-muted-foreground"
            :data-testid="id('first')"
          >
            {{ t('close.result.first') }}
          </p>
          <p
            v-if="unpricedAccounts.length > 0"
            class="px-2 pt-1 pb-1 text-xs text-warning"
            :data-testid="id('unpriced-accounts')"
          >
            {{ t('breakdown.unpricedAccounts', { names: unpricedAccounts.join(', ') }) }}
          </p>
        </div>
      </section>

      <!-- On a phone the picture follows the reasons; on a wide window it goes under both cards. -->
      <div v-if="$slots.picture" class="min-w-0 @4xl:order-last @4xl:col-span-2">
        <slot name="picture" />
      </div>

      <section
        v-if="result.inflows"
        class="flex flex-col gap-2"
        :aria-labelledby="id('flows-title')"
      >
        <!-- The dates drop under the heading where a phone has no room for both on one line. -->
        <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <component :is="heading" :id="id('flows-title')" class="text-base font-medium">
            {{ t('close.result.flows') }}
          </component>
          <span v-if="window" class="text-sm text-muted-foreground" :data-testid="id('window')">
            {{ window }}
          </span>
        </div>
        <div class="rounded-xl bg-surface p-2 shadow-card">
          <dl class="flex flex-col">
            <div class="flex min-h-11 flex-wrap items-baseline justify-between gap-x-3 px-2 py-2">
              <dt class="text-sm text-ink">
                {{ t('close.result.inflows') }}
              </dt>
              <dd class="ms-auto" :data-testid="id('inflows')">
                <AmountLockup v-bind="lockup(result.inflows)" variant="in" class="text-base" />
              </dd>
            </div>
            <div v-if="result.outflows" class="flex flex-col gap-0.5 px-2 py-2">
              <div class="flex flex-wrap items-baseline justify-between gap-x-3">
                <dt class="text-sm text-ink">
                  {{ t('close.result.outflows') }}
                </dt>
                <dd class="ms-auto" :data-testid="id('outflows')">
                  <OutflowsAmount :amount="result.outflows" class="text-base text-ink" />
                </dd>
              </div>
              <div class="flex flex-wrap items-baseline justify-between gap-x-3">
                <dt class="text-xs text-muted-foreground" :data-testid="id('plan-label')">
                  {{ planLabel }}
                </dt>
                <dd v-if="result.plannedOutgo" class="ms-auto" :data-testid="id('plan')">
                  <!-- The plan of a month that is over is a measure for what left above it: none of it went. -->
                  <AmountLockup v-bind="lockup(result.plannedOutgo)" class="text-xs text-ink" />
                </dd>
                <dd v-else class="ms-auto text-xs text-muted-foreground" :data-testid="id('plan')">
                  {{
                    t(
                      result.unconvertible.plan
                        ? 'close.result.planUnknown'
                        : 'close.result.noPlan',
                    )
                  }}
                </dd>
              </div>
              <p
                v-if="besideHome"
                class="pt-0.5 text-xs text-muted-foreground"
                :data-testid="id('outflows-how')"
              >
                {{ t('breakdown.outflowsHow') }}
              </p>
            </div>
          </dl>
          <p
            v-if="unpricedInflows.length > 0"
            class="px-2 pt-1 pb-1 text-xs text-warning"
            :data-testid="id('unpriced-inflows')"
          >
            {{ t('breakdown.unpricedInflows', { names: unpricedInflows.join(', ') }) }}
          </p>
          <!-- Only an account that had money left on it is named, so the line is an amount too. -->
          <p
            v-if="leftAccounts.length > 0 && !amountsHidden()"
            class="px-2 pt-1 pb-1 text-xs text-muted-foreground"
            :data-testid="id('left')"
          >
            {{ t('close.result.left', { names: leftAccounts.join(', ') }) }}
          </p>
        </div>
      </section>
    </div>
  </div>
</template>
