<script setup lang="ts">
/** One source: what it brings, when it pays, and every receipt that actually came from it. */
import { computed, ref, watch } from 'vue';
import { PlusIcon } from '@lucide/vue';
import { useI18n } from 'vue-i18n';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';
import { formatOwnMoney } from '@/shared/money/format';
import { useRoute, useRouter } from 'vue-router';
import type { IncomeSourceDto, InflowDto } from '@magermoney/contracts';
import { netMonthly } from '@magermoney/domain';
import PaydayActions from './PaydayActions.vue';
import { paydayOptions, usePaydayMark } from '../application/payday';
import {
  AmountLockup,
  Badge,
  Button,
  SkeletonHead,
  SkeletonRows,
  revealFirst,
  useToast,
} from '@magermoney/ui';
import { useAccounts, useNamedAccounts } from '@/modules/accounts';
import { useCurrencyRegistry } from '@/modules/currencies';
import { MoneyText, useDisplayCurrency } from '@/modules/rates';
import { deleteErrorKeyFor, errorKeyFor, staysFor } from '@/shared/api/error-messages';
import { usePageAction, useRecordTitle, fitsBar } from '@/shared/layout/page-bar';
import DayRail from '@/shared/dates/DayRail.vue';
import { byDay } from '@/shared/dates/by-day';
import { formatDay, type DateLocale } from '@/shared/dates/format';
import { DeleteQuestion, useDeleteQuestion, useDeletionEnd, useOneWrite } from '@/shared/forms';
import { payDaysLabel } from '../domain/labels';
import { toIncomeSource } from '../domain/mappers';
import { INCOME_SOURCES_KEY, useIncomeSources } from '../application/use-income-sources';
import {
  useDeleteIncomeSource,
  useUpdateIncomeSource,
} from '../application/use-income-source-mutations';
import { inflowsKey, useInflows } from '../application/use-inflows';
import InflowRow from './InflowRow.vue';
import InflowSheet from './InflowSheet.vue';
import { todayIso } from '@/shared/dates/today';

const route = useRoute();
const router = useRouter();
const { t, locale } = useI18n();
const { toast } = useToast();
const id = computed(() => String(route.params.id));
const { dtos } = useIncomeSources();
const dto = computed(() => dtos.value.find((item) => item.id === id.value));
const { state, retry, retrying } = useReadRegion({
  keys: () => [INCOME_SOURCES_KEY],
  has: () => dto.value !== undefined,
});
const registry = useCurrencyRegistry();
const { accounts } = useAccounts();
const inflowParams = () => ({ sourceId: id.value });
const { dtos: inflows, inflows: payments, isLoaded: loaded } = useInflows(inflowParams);
const {
  unknown,
  problem: accountProblem,
  retry: retryAccounts,
  retrying: retryingAccounts,
} = useNamedAccounts(
  () => inflows.value.map((i) => i.accountId ?? ''),
  () => true,
);
const receipts = computed(() => byDay(inflows.value, (i) => i.receivedOn));
const {
  state: inflowState,
  retry: inflowRetry,
  retrying: inflowRetrying,
} = useReadRegion({ keys: () => [inflowsKey(inflowParams())] });
const { update } = useUpdateIncomeSource();
const { remove } = useDeleteIncomeSource();
/** Whatever is done to the source from here, the marks of a payday included. */
const writes = useOneWrite();

const uiLocale = computed(() => locale.value as DateLocale);
const source = computed(() => (dto.value ? toIncomeSource(dto.value, registry.value) : undefined));

useRecordTitle(
  () => dto.value?.name,
  () => t('income.detailTitle'),
);
/*
 * Writing down money that arrived is what this screen is opened for, so it is
 * the bar's action rather than the first of four buttons in a row.
 */
usePageAction(() =>
  dto.value
    ? {
        label: t('action.record'),
        icon: PlusIcon,
        ariaLabel: t('inflows.record'),
        onSelect: () => openSheet(),
        disabled: writes.busy.value,
        testid: 'source-record-inflow',
      }
    : null,
);
const net = computed(() => (source.value ? netMonthly(source.value) : undefined));
const { current } = useDisplayCurrency();
const { mark } = usePaydayMark(writes);
const options = computed(() => paydayOptions(source.value, todayIso(), uiLocale.value));
const days = computed(() => payDaysLabel(dto.value?.payDays ?? []));
/** Only what has started and is not over can be ended today. */
const isCurrent = computed(() => {
  const today = todayIso();
  const { activeFrom, activeTo } = dto.value ?? { activeFrom: today, activeTo: null };
  return activeFrom <= today && (activeTo == null || activeTo >= today);
});
const accountName = (accountId: string | null) =>
  accountId ? (accounts.value.find((a) => a.id === accountId)?.name ?? '…') : undefined;
const question = useDeleteQuestion<IncomeSourceDto>();
const sheetOpen = ref(false);
const editing = ref<InflowDto | undefined>();
watch(
  [dto, () => route.query.record],
  async ([value, record]) => {
    if (!value || record !== '1') return;
    const path = route.path;
    // Navigation dismisses the reveal prompt, so ask only once the query is gone.
    if ((await router.replace({ path })) || route.path !== path) return;
    const show = () => {
      if (route.path === path) openSheet();
    };
    if (revealFirst(show)) show();
  },
  { immediate: true },
);
function openSheet(inflow?: InflowDto) {
  editing.value = inflow;
  sheetOpen.value = true;
}

function end() {
  const seen = dto.value;
  if (writes.busy.value || !seen || !revealFirst()) return;
  void writes.run('end', () => update(seen.id, { activeTo: todayIso() }, seen), {
    kind: 'source',
    failed: (e) => toast(() => t(errorKeyFor(e, 'income.source.failed'))),
  });
}
const deletion = useDeletionEnd('source', () =>
  router.replace({ path: '/plan', query: { tab: 'income' } }),
);
async function del(record: IncomeSourceDto) {
  if (inflowState.value !== 'ready' || inflows.value.length) return;
  await writes.run('delete', () =>
    deletion(() => remove(record), {
      failed(e) {
        if (question.askAgain(e)) return () => {};
        const key = () => deleteErrorKeyFor(e, 'income.source.deleteFailed');
        const said = toast(() => t(key()), staysFor(key()));
        return () => toast.dismiss(said);
      },
    }),
  );
}
</script>

<template>
  <section v-if="dto && source && net" class="pb-8">
    <header>
      <div class="flex items-center gap-2">
        <!-- The bar carries this on a phone; a wide window's bar carries the links. -->
        <h1
          class="min-w-0 text-lg font-semibold tracking-[-0.01em] wrap-anywhere hyphens-auto md:text-2xl"
          :class="fitsBar(dto.name) && 'sr-only md:not-sr-only'"
          data-testid="source-title"
        >
          {{ dto.name }}
        </h1>
        <Badge v-if="dto.separate" variant="secondary">
          {{ t('income.separate') }}
        </Badge>
        <Badge v-if="dto.isPrimary" variant="secondary">
          {{ t('income.primary') }}
        </Badge>
      </div>
      <p class="mt-4 text-[32px] leading-[1.1]" data-testid="source-net-monthly">
        <AmountLockup
          wrap
          variant="in"
          class="text-start"
          :amount="net.toString()"
          :code="net.currency.code"
          :scale="net.currency.scale"
          :locale="uiLocale"
        />
      </p>
      <p class="text-sm text-muted-foreground">
        {{ t('income.perMonth') }}
        <template v-if="net.currency.code !== current">
          ·
          <MoneyText :amount="net.toString()" :currency="net.currency.code" />
        </template>
      </p>
      <p class="mt-3 text-sm text-muted-foreground">
        {{ t('income.gross', { amount: formatOwnMoney(source.grossAmount, uiLocale) }) }}
      </p>
      <p v-if="!dto.separate" class="text-sm text-muted-foreground">
        {{ days ? t('income.payDays', { days }) : t('income.irregular') }}
      </p>
      <p class="text-sm text-muted-foreground">
        {{
          dto.activeTo
            ? t('income.periodEnded', {
                from: formatDay(dto.activeFrom, uiLocale),
                to: formatDay(dto.activeTo, uiLocale),
              })
            : t('income.period', { from: formatDay(dto.activeFrom, uiLocale) })
        }}
      </p>
    </header>
    <!--
      What is left after the bar took "Record": rarer, so it sits quietly under
      the figures. The delete is not here but at the foot of the screen.
    -->
    <div class="mt-6 flex flex-wrap gap-2">
      <Button
        variant="outline"
        class="min-h-9 pointer-coarse:min-h-11"
        :disabled="writes.busy.value"
        data-testid="source-edit"
        @click="router.push(`/plan/income/${dto.id}/edit`)"
      >
        {{ t('income.source.edit') }}
      </Button>
      <Button
        v-if="isCurrent"
        variant="outline"
        class="h-auto min-h-9 max-w-full whitespace-normal pointer-coarse:min-h-11"
        :disabled="writes.busy.value"
        :pending="writes.is('end')"
        :pending-label="t('pending.ending')"
        data-testid="source-end"
        @click="end"
      >
        {{ t('income.source.end') }}
      </Button>
    </div>

    <div
      v-if="!dto.separate && (options.length || dto.paidThrough)"
      class="mt-4 border-t border-border pt-2"
    >
      <PaydayActions
        :source="source"
        :row="dto"
        :inflows="loaded ? payments : undefined"
        :writes="writes"
      />
      <div
        v-if="dto.paidThrough"
        class="flex flex-wrap items-center justify-between gap-x-3 text-sm text-muted-foreground"
      >
        <span>{{ t('income.paidThrough', { date: formatDay(dto.paidThrough, uiLocale) }) }}</span>
        <Button
          variant="ghost"
          class="min-h-11 text-accent-foreground"
          :disabled="writes.busy.value"
          :pending="writes.is('undo')"
          :pending-label="t('pending.undoing')"
          data-testid="payday-undo"
          @click="mark(dto, null, 'undo')"
        >
          {{ t('income.undoPay') }}
        </Button>
      </div>
    </div>

    <h2 class="mt-8 text-base font-medium">
      {{ t('income.source.inflows') }}
    </h2>
    <ReadProblem
      v-if="hasReadProblem(inflowState)"
      :state="inflowState"
      :title="t('readState.inflows')"
      :pending="inflowRetrying"
      @retry="inflowRetry"
    />
    <SkeletonRows v-else-if="inflowState === 'loading'" lead="day" class="mt-2" />
    <p v-else-if="inflows.length === 0" class="mt-2 text-sm text-muted-foreground">
      {{ t('income.source.noInflows') }}
    </p>
    <ReadProblem
      v-else-if="accountProblem && (unknown || retryingAccounts)"
      :state="accountProblem === 'missing' ? 'failed' : accountProblem"
      :title="t('accounts.balance.accountsProblem')"
      :pending="retryingAccounts"
      @retry="retryAccounts"
    />
    <ul v-else class="mt-2 flex flex-col gap-1 rounded-xl bg-surface p-2 shadow-card">
      <DayRail v-for="[day, rows] in receipts" :key="day" :day="day" show-year>
        <li v-for="i in rows" :key="i.id">
          <InflowRow
            :separate="!!dto.separate"
            :inflow="i"
            :account-name="accountName(i.accountId)"
            @select="openSheet"
          />
        </li>
      </DayRail>
    </ul>

    <!-- A source that has paid is kept by the server, so the screen does not offer what will be refused. -->
    <p
      v-if="inflows.length > 0"
      class="mt-10 text-sm text-pretty text-muted-foreground"
      data-testid="source-kept"
    >
      {{ t(isCurrent ? 'income.source.keptEnd' : 'income.source.kept') }}
    </p>
    <div v-else-if="inflowState === 'ready'" class="mt-10">
      <Button
        variant="destructive"
        class="h-auto min-h-11 max-w-full rounded-xl px-4 whitespace-normal"
        :disabled="writes.busy.value"
        :pending="writes.is('delete')"
        :pending-label="t('pending.deleting')"
        data-testid="source-delete"
        @click="question.ask(dto)"
      >
        {{ t('income.source.delete') }}
      </Button>
    </div>

    <InflowSheet v-model:open="sheetOpen" :source-id="dto.id" :inflow="editing" />

    <DeleteQuestion
      :question="question"
      :title="t('income.source.deleteTitle', { name: question.about.value?.name ?? dto.name })"
      :body="t('income.source.deleteBody')"
      :confirm="t('income.source.delete')"
      :cancel="t('income.source.cancel')"
      :names="['grossAmount']"
      destructive
      :busy="writes.is('delete')"
      testid="source-delete"
      @confirm="del"
    />
  </section>
  <ReadProblem
    v-else-if="hasReadProblem(state)"
    :state="state"
    :title="t('readState.incomeSource')"
    :pending="retrying"
    @retry="retry"
  />
  <!-- What it brings a month, how it pays, and what has come. -->
  <div v-else-if="state === 'loading'" class="flex flex-col gap-8">
    <SkeletonHead :lines="4" class="[--hero-size:2rem]" />
    <SkeletonRows title lead="day" />
  </div>
  <!-- The list answered and this id is not in it: a stale link, or the source was just deleted. -->
  <div v-else class="mt-10 text-center">
    <p class="text-sm text-muted-foreground">
      {{ t('income.source.notFound') }}
    </p>
    <Button as-child variant="outline" class="mt-4 min-h-9 pointer-coarse:min-h-11">
      <RouterLink :to="{ path: '/plan', query: { tab: 'income' } }" data-testid="source-back">
        {{ t('income.title') }}
      </RouterLink>
    </Button>
  </div>
</template>
