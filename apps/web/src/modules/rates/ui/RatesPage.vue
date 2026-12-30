<script setup lang="ts">
/** What one unit of each reporting currency is worth in the display currency today, and which of those numbers were typed by hand. */
import { computed, ref } from 'vue';
import { RefreshCwIcon } from '@lucide/vue';
import { useI18n } from 'vue-i18n';
import type { RateDto } from '@magermoney/contracts';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';
import { formatDay } from '@/shared/dates/format';
import { DeleteQuestion, useDeleteQuestion } from '@/shared/forms';
import {
  Badge,
  Button,
  CurrencyIcon,
  PullToRefresh,
  SkeletonLine,
  SkeletonRows,
  amountsHidden,
  hiddenAmountLabel,
  revealFirst,
  useToast,
} from '@magermoney/ui';
import { CURRENCIES_KEY, toCurrency, useCurrencyList } from '@/modules/currencies';
import { Money } from '@magermoney/domain';
import { formatQuote, type MoneyLocale } from '@/shared/money/format';
import { usePageAction, usePageTitle } from '@/shared/layout/page-bar';
import { errorKeyFor } from '@/shared/api/error-messages';
import { conversionRates } from '../application/oldest-rate';
import { isStaleRate } from '../domain';
import { useDisplayCurrency } from '../application/use-display-currency';
import { ratesKey, useRates } from '../application/use-rates';
import { useManualRate } from '../application/use-manual-rate';
import { useRefreshRates } from '../application/use-refresh-rates';
import ManualRateSheet from './ManualRateSheet.vue';

const { t, locale } = useI18n();
const { toast } = useToast();
const { currencies } = useCurrencyList();
const { state, retry, retrying, refreshFailed } = useReadRegion({
  keys: () => [ratesKey(), CURRENCIES_KEY],
});
const { current } = useDisplayCurrency();
const { table, rows } = useRates();

usePageTitle(() => t('rates.title'));

/*
 * Pulling the list down is the gesture; the bar's action is the same call for
 * anyone who is not holding the phone — a keyboard, a pointer, a screen reader.
 */
const { refresh, isPending: refreshing } = useRefreshRates();
/** By the button. Pulled, the list has a ring of its own, and one wait is shown in one place. */
const pressed = ref(false);
async function refreshRates() {
  try {
    const { refreshed } = await refresh();
    // Already fresh is not a failure, and must not read like one.
    if (!refreshed) toast(t('rates.alreadyFresh'));
  } catch {
    toast(t('rates.refreshFailed'));
  }
}
async function press() {
  pressed.value = true;
  await refreshRates();
  pressed.value = false;
}
usePageAction(() => ({
  label: t('rates.refresh'),
  icon: RefreshCwIcon,
  ariaLabel: t('rates.refreshAria'),
  onSelect: () => void press(),
  pending: pressed.value,
  disabled: refreshing.value && !pressed.value,
  pendingLabel: t('pending.updating'),
  testid: 'rates-refresh',
}));

const { remove } = useManualRate();
const byCode = computed(() => new Map(rows.value.map((r) => [r.base, r])));
const uiLocale = computed(() => locale.value as MoneyLocale);

/* The display currency itself is quoted in USD, even if USD isn't connected. */
const oldest = computed(
  () =>
    conversionRates(rows.value, [...currencies.value.map((c) => c.code), 'USD'], current.value)[0],
);
const rowList = computed(() =>
  currencies.value
    .map((c) => {
      const display = c.code === current.value;
      const target = display ? 'USD' : current.value;
      const one = table.value?.convert(Money.of('1', toCurrency(c)), target);
      const price = (spoken: boolean) =>
        one?.isOk() ? formatQuote(one.value, uiLocale.value, { spoken }) : t('rates.noRate');
      const text = price(false);
      const spoken =
        one?.isOk() && amountsHidden() ? `${hiddenAmountLabel()}, ${target}` : price(true);
      const quote = byCode.value.get(c.code);
      // USD has no quote of its own. For a cross rate keep both publication days.
      const dates = [quote, byCode.value.get(target)].flatMap((row) =>
        row && row.base !== 'USD'
          ? [{ base: row.base, date: row.date, stale: isStaleRate(row.date) }]
          : [],
      );
      return {
        code: c.code,
        kind: c.kind,
        text,
        spoken,
        display,
        dates,
        manual: quote?.source === 'manual',
      };
    })
    .sort((a, b) => Number(b.display) - Number(a.display)),
);
const open = ref(false);
const base = ref<string | undefined>();
/** With no code the sheet begins in the currency every new record does. */
function edit(code?: string) {
  base.value = code;
  open.value = true;
}
/** Asked about only when the rate was changed elsewhere since: it is one number, typed again in a moment. */
const question = useDeleteQuestion<RateDto>();
/** The currency whose own rate is on its way out. */
const going = ref<string>();
async function removeManual(quote: RateDto | undefined) {
  if (quote?.source !== 'manual' || !revealFirst()) return;
  going.value = quote.base;
  try {
    await remove(quote);
  } catch (e) {
    if (!question.askAgain(e)) toast(() => t(errorKeyFor(e, 'rates.failed')));
  } finally {
    going.value = undefined;
  }
}
</script>

<template>
  <section class="pb-8">
    <!-- The bar carries this on a phone; a wide window's bar carries the links. -->
    <h1 class="sr-only text-2xl font-semibold tracking-[-0.01em] md:not-sr-only">
      {{ t('rates.title') }}
    </h1>
    <p v-if="state === 'ready' && oldest" class="mt-1 text-xs text-muted-foreground">
      {{
        t('rates.asOf', {
          base: oldest.base,
          date: formatDay(oldest.date, uiLocale),
          code: current,
        })
      }}
      <span v-if="refreshFailed" role="status">· {{ t('readState.refreshFailed') }}</span>
    </p>
    <p v-else-if="state === 'ready'" class="mt-1 text-xs text-muted-foreground">
      {{
        !rows.length
          ? t('readState.ratesEmpty')
          : current !== 'USD'
            ? current + ' · ' + t('rates.noRate')
            : currencies.every((c) => c.code === current)
              ? t('rates.unneeded')
              : t('rates.noRate')
      }}
    </p>
    <SkeletonLine v-else-if="state === 'loading'" size="xs" class="mt-1 w-56" />
    <!-- The list is what goes stale, so the list is what is pulled. -->
    <PullToRefresh :disabled="pressed" :busy-label="t('rates.refreshing')" @refresh="refreshRates">
      <ReadProblem
        v-if="hasReadProblem(state)"
        :state="state"
        :title="t('readState.rates')"
        :pending="retrying"
        @retry="retry"
      />
      <SkeletonRows v-else-if="state === 'loading'" plain lead="disc" :rows="4" class="mt-4" />
      <ul v-else-if="rowList.length > 0" class="mt-4 divide-y divide-border/60">
        <li
          v-for="r in rowList"
          :key="r.code"
          :data-testid="`rate-row-${r.code}`"
          class="flex min-h-12 flex-wrap items-center gap-x-[12px] py-2"
        >
          <CurrencyIcon :code="r.code" :kind="r.kind" :size="24" />
          <span class="min-w-0 grow text-sm wrap-anywhere">
            {{ t('rates.one', { code: r.code }) }}
            <span v-if="r.display" class="block text-xs text-muted-foreground">{{
              t('rates.display')
            }}</span>
            <span
              v-for="day in r.dates"
              :key="day.base"
              class="block text-xs"
              :class="day.stale ? 'text-warning' : 'text-muted-foreground'"
            >
              <template v-if="day.base !== r.code || r.dates.length > 1"
                >{{ day.base }} ·
              </template>
              {{ formatDay(day.date, uiLocale)
              }}<template v-if="day.stale"> · {{ t('rates.old') }}</template>
            </span>
          </span>
          <Badge v-if="r.manual" variant="secondary">
            {{ t('rates.manual') }}
          </Badge>
          <span
            v-if="r.code === 'USD'"
            class="ms-auto max-w-full text-end text-[min(var(--text-sm),7vw)] font-medium wrap-anywhere tabular-nums"
          >
            <template v-if="r.display">{{ t('rates.identity') }}</template>
            <template v-else>
              <span aria-hidden="true">{{ r.text }}</span>
              <span class="sr-only">{{ r.spoken }}</span>
            </template>
          </span>
          <button
            v-else
            type="button"
            class="ms-auto min-h-11 max-w-full text-end text-[min(var(--text-sm),7vw)] font-medium wrap-anywhere tabular-nums"
            :aria-label="`${t('rates.one', { code: r.code })} = ${r.spoken}`"
            @click="edit(r.code)"
          >
            {{ r.text }}
          </button>
          <Button
            v-if="r.manual"
            variant="ghost"
            size="icon-xs"
            class="h-auto min-h-9 min-w-9 pointer-coarse:min-h-11"
            :disabled="going !== undefined"
            :pending="going === r.code"
            :pending-label="t('pending.deleting')"
            :aria-label="t('rates.remove')"
            :data-testid="`rate-remove-${r.code}`"
            @click="removeManual(byCode.get(r.code))"
          >
            ×
          </Button>
        </li>
      </ul>
    </PullToRefresh>
    <!-- Not before the list: how long that is nobody knows, and the button would jump. -->
    <Button
      v-if="state !== 'loading'"
      class="mt-6 h-auto min-h-11 w-full py-3 whitespace-normal wrap-anywhere"
      variant="outline"
      size="lg"
      data-testid="rates-set-manual"
      @click="edit()"
    >
      {{ t('rates.setManual') }}
    </Button>
    <DeleteQuestion
      :question="question"
      :title="t('rates.removeTitle', { code: question.about.value?.base ?? '' })"
      :body="t('rates.removeBody')"
      :confirm="t('rates.removeConfirm')"
      :cancel="t('rates.cancel')"
      :names="['value', 'date']"
      :labels="{ date: 'rates.date' }"
      testid="rate-remove"
      @confirm="removeManual"
    />
    <ManualRateSheet v-model:open="open" :base="base" />
  </section>
</template>
