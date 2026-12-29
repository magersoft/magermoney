<script setup lang="ts">
import { bankColours } from '../domain/bank-colours';
/**
 * Every account there is, by provider: the total on top, the filter next to it,
 * and under them the accounts of each bank on a sheet of their own. The row
 * says what an account holds and what that is worth in the display currency, so
 * the largest one is found by reading one column.
 *
 * The total is summed from a dozen currencies, so the footnote — which rate,
 * which date — is part of the figure rather than a caption
 * (docs/design/direction.md).
 *
 * The filter is stated twice on purpose: the sheet is how it is set, the chips
 * are how it is read and dropped one at a time. What a screen of numbers is
 * filtered by is half of what the numbers mean, and the total, the count and
 * the list all answer to it together.
 */
import BankShares from './BankShares.vue';
import { bankShares, type ShareLabel } from '../application/bank-shares';
import { computed, useId, useTemplateRef, ref, onScopeDispose, watch } from 'vue';
import { PlusIcon, SlidersHorizontalIcon } from '@lucide/vue';
import { useCountryWords } from '@/shared/countries/words';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import {
  AmountLockup,
  cardFillStyle,
  amountsHidden,
  Button,
  FilterChipRow,
  HeroAmount,
  PullToRefresh,
  RouteError,
  Skeleton,
  useToast,
  type AmountLocale,
  type FilterChipItem,
} from '@magermoney/ui';
import { CURRENCIES_KEY, useCurrencies } from '@/modules/currencies';
import {
  RateNote,
  oldestRate,
  ratesKey,
  useConvertToDisplay,
  useRates,
  useRefreshRates,
} from '@/modules/rates';
import { formatMoney } from '@/shared/money/format';
import { usePageAction, usePageTitle } from '@/shared/layout/page-bar';
import ScreenNotice from '@/shared/layout/ScreenNotice.vue';
import { useScreenRefresh } from '@/shared/query/use-screen-refresh';
import { useReadRegion } from '@/shared/query/screen-state';
import { useCapitalSummary } from '../application/use-capital-summary';
import { accountSections, archivedRows } from '../application/account-list';
import { useAccountMoney } from '../application/use-account-money';
import { ACCOUNTS_KEY, useAccounts } from '../application/use-accounts';
import { useFilteredAccounts } from '../application/use-filtered-accounts';
import { EMPTY_FILTER, activeFilterCount, type AccountFilter } from '../domain/account-filter';
import { ACCOUNT_KIND_KEYS } from '../domain/labels';
import AccountsFilterSheet from './AccountsFilterSheet.vue';
import AccountRow from './AccountRow.vue';
import OldBalances from './OldBalances.vue';

const {
  pane = false,
  openId = null,
  leads = true,
} = defineProps<{
  /** Beside an open account: the bar's corner is that account's, so the list keeps its action by itself. */
  pane?: boolean;
  /** The account that stands open beside the list. */
  openId?: string | null;
  /** Whether the list names the screen. Not once an account was chosen: the heading is that account's. */
  leads?: boolean;
}>();
const filter = defineModel<AccountFilter>('filter', { default: () => EMPTY_FILTER });
const showArchived = defineModel<boolean>('archive', { default: false });

const { t, locale } = useCountryWords();
const router = useRouter();
const route = useRoute();
const { summary } = useCapitalSummary();
/* The skeleton is only for a list that is on its way; anything else says why it is not. */
const { state, retry, retrying, refreshFailed } = useReadRegion({
  keys: () => [ACCOUNTS_KEY, ratesKey(), CURRENCIES_KEY],
  ready: () => summary.value !== undefined,
});
const { convertToDisplay, current: baseCode } = useConvertToDisplay();
const amountLocale = computed(() => locale.value as AmountLocale);

const listId = useId();
const filterOpen = defineModel<boolean>('busy', { default: false });
/* Where focus goes back to when the sheet closes, whichever way it was closed. */
const filterButton = useTemplateRef<{ $el: HTMLElement }>('filterButton');

const active = computed(() => (summary.value?.groups ?? []).flatMap((g) => g.accounts));
const { inForce, shown, choices, total, unconvertible } = useFilteredAccounts(summary, filter);
const filterCount = computed(() => activeFilterCount(inForce.value));
const currencies = useCurrencies();
const displayScale = computed(
  () => currencies.value.find((c) => c.code === baseCode.value)?.scale ?? 2,
);

function applyFilter(next: AccountFilter) {
  filter.value = next;
  filterOpen.value = false;
}

const { accounts: dtos } = useAccounts();
const colours = computed(() => bankColours(dtos.value));
const sections = computed(() =>
  accountSections(shown.value, dtos.value, convertToDisplay, baseCode.value),
);
const banks = computed(() =>
  sections.value.map((s) => ({
    name: s.bank || t('accounts.noProvider'),
    fill: colours.value.bank(s.bank),
  })),
);
const shares = computed(() => bankShares(sections.value, amountsHidden()));
const percent = computed(
  () => new Intl.NumberFormat(locale.value, { style: 'percent', maximumFractionDigits: 0 }),
);
function label(part: ShareLabel) {
  if (typeof part === 'number') return percent.value.format(part / 100);
  return part === 'noRate'
    ? t('dashboard.where.noRate')
    : part === 'under'
      ? t('dashboard.capital.under')
      : t('dashboard.capital.debt');
}
const lit = ref<number | null>(null);
let timer: ReturnType<typeof setTimeout> | undefined;
function clear() {
  clearTimeout(timer);
  lit.value = null;
}
watch(shares, clear);
onScopeDispose(clear);
function jump(index: number) {
  const heading = document.getElementById(listId + '-' + index);
  if (!heading) return;
  clear();
  heading.focus({ preventScroll: true });
  heading.scrollIntoView({
    block: 'start',
    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
  });
  lit.value = index;
  timer = setTimeout(clear, 2000);
}
const archived = computed(() =>
  archivedRows(summary.value?.archived ?? [], dtos.value, convertToDisplay, baseCode.value),
);

/*
 * Every second line on the screen rests on a rate, so the day under the total is
 * the oldest of them all. Where nothing is converted there is no rate to date.
 */
const { rows: rates } = useRates();
const rateDay = computed(() => {
  const foreign = [...shown.value, ...(showArchived.value ? (summary.value?.archived ?? []) : [])]
    .map((a) => a.balance.currency.code)
    .filter((code) => code !== baseCode.value);
  return foreign.length === 0 ? null : oldestRate(rates.value, [baseCode.value, ...foreign]);
});
/* Counted as nothing in the total over the list. Hidden, the rows do not say it and neither does this. */
const unwritten = computed(() =>
  amountsHidden() ? 0 : sections.value.flatMap((s) => s.rows).filter((row) => !row.written).length,
);
const { needsCode } = useAccountMoney();

/*
 * One chip per value, so each can be dropped on its own. The id says which
 * group the value came from, because «RU» is both a country and, in some
 * wallets, nothing else.
 */
const chips = computed<FilterChipItem[]>(() => {
  const f = inForce.value;
  const money = (amount: string) =>
    formatMoney(amount, baseCode.value, amountLocale.value, { scale: displayScale.value });
  const labelled = [
    ...f.currencies.map((code) => ({ id: `currencies:${code}`, label: code })),
    ...f.countries.map((code) => ({ id: `countries:${code}`, label: t(`country.${code}`) })),
    ...f.kinds.map((kind) => ({ id: `kinds:${kind}`, label: t(ACCOUNT_KIND_KEYS[kind]) })),
    ...f.cardTypes.map((type) => ({
      id: `cardTypes:${type}`,
      label: t(`accounts.filter.cardTypes.${type}`),
    })),
    ...(f.expiry === 'any'
      ? []
      : [{ id: 'expiry', label: t(`accounts.filter.expiry.${f.expiry}`) }]),
    ...(f.min
      ? [{ id: 'min', label: t('accounts.filter.minChip', { amount: money(f.min) }) }]
      : []),
    ...(f.max
      ? [{ id: 'max', label: t('accounts.filter.maxChip', { amount: money(f.max) }) }]
      : []),
  ];
  return labelled.map((c) => ({
    ...c,
    removeLabel: t('accounts.filter.remove', { label: c.label }),
  }));
});

function dropChip(id: string) {
  const [group, value] = id.split(':') as [string, string | undefined];
  const f = filter.value;
  if (group === 'expiry') filter.value = { ...f, expiry: 'any' };
  else if (group === 'min' || group === 'max') filter.value = { ...f, [group]: '' };
  else {
    const key = group as 'currencies' | 'countries' | 'kinds' | 'cardTypes';
    filter.value = { ...f, [key]: (f[key] as readonly string[]).filter((v) => v !== value) };
  }
}

const unconvertibleCodes = computed(() =>
  [...new Set(unconvertible.value.map((a) => a.balance.currency.code))].join(', '),
);
const isEmpty = computed(
  () =>
    summary.value !== undefined && active.value.length === 0 && summary.value.archived.length === 0,
);

/*
 * Alone among the tabs, this screen never says its own name: it leads with the
 * total, the way the reference does, and «Счета» would fight that. So the bar
 * says it. The Plan and the settings screen carry a heading of their own and
 * leave the bar's middle alone rather than saying it twice.
 */
usePageTitle(() => (leads ? t('accounts.title') : null));

/*
 * The list's one action. The empty screen keeps its own button — there the
 * invitation is the whole screen, and a word in the corner is not one.
 */
const add = () => void router.push('/accounts/new');
usePageAction(() =>
  pane
    ? null
    : {
        label: t('action.add'),
        icon: PlusIcon,
        ariaLabel: t('accounts.add'),
        onSelect: add,
        testid: 'accounts-add-action',
      },
);

/*
 * The total on this screen is every account converted, so the gesture asks for
 * today's rates before it re-reads the accounts themselves.
 */
const { toast } = useToast();
const { refresh: refreshRates } = useRefreshRates();
const { refresh, isPending: refreshing } = useScreenRefresh(refreshRates);
async function refreshAccounts() {
  if (!(await refresh())) toast(t('rates.refreshFailed'));
}
/* Another try reloads everything on screen, the currency list under the rates included. */
</script>

<template>
  <PullToRefresh
    :refreshing="refreshing"
    :busy-label="t('a11y.refreshing')"
    @refresh="refreshAccounts"
  >
    <section class="flex flex-col gap-6 pb-8">
      <h1 v-if="leads" class="sr-only">
        {{ t('accounts.title') }}
      </h1>

      <header v-if="state === 'ready' || state === 'loading'" class="flex flex-col gap-1 pt-1">
        <div class="flex flex-wrap items-center justify-between gap-x-3">
          <h2 class="flex min-h-11 items-center text-base font-medium">
            {{ t('accounts.total') }}
          </h2>

          <div class="flex flex-wrap gap-2">
            <!--
            One quiet button where the select stood: it opens every question at
            once, and says how many are answered, so a narrowed total is never
            mistaken for all of it.
          -->
            <Button
              v-if="active.length > 1"
              ref="filterButton"
              variant="outline"
              size="sm"
              data-testid="accounts-filter-open"
              aria-haspopup="dialog"
              :aria-expanded="filterOpen"
              :aria-label="
                filterCount > 0
                  ? t('accounts.filter.openActive', { n: filterCount }, filterCount)
                  : undefined
              "
              class="min-h-11 shrink-0 gap-2 rounded-full px-4"
              @click="filterOpen = true"
            >
              <SlidersHorizontalIcon aria-hidden="true" class="size-4" />
              {{ t('accounts.filter.open') }}
              <span
                v-if="filterCount > 0"
                data-testid="accounts-filter-count"
                aria-hidden="true"
                class="bg-primary text-primary-foreground grid min-w-5 place-items-center rounded-full px-1.5 font-mono text-xs leading-5 tabular-nums"
                >{{ filterCount }}</span
              >
            </Button>
            <Button
              v-if="pane"
              variant="outline"
              size="sm"
              data-testid="accounts-add-action"
              :aria-label="t('accounts.add')"
              class="min-h-11 shrink-0 rounded-full px-4"
              @click="add"
            >
              {{ t('action.add') }}
            </Button>
          </div>
        </div>

        <Skeleton
          v-if="!summary || !total"
          class="mt-1 h-10 w-48"
          data-testid="accounts-total-loading"
        />
        <HeroAmount
          v-else
          data-testid="capital-total"
          class="[--hero-size:2.5rem]"
          :show-code="needsCode(total.currency.code)"
          :amount="total.toString()"
          :code="total.currency.code"
          :scale="total.currency.scale"
          :locale="amountLocale"
        />
        <!-- How many accounts the figure and the list under it are about, and at which rate. -->
        <div
          v-if="summary"
          class="flex flex-wrap items-center gap-x-1 text-sm text-muted-foreground"
        >
          <span v-if="shown.length > 0" data-testid="accounts-count">
            {{ t('accounts.count', { n: shown.length }, shown.length) }}
          </span>
          <span v-if="shown.length > 0 && rateDay" aria-hidden="true" class="me-2">·</span>
          <!-- Cancel only the link padding. A wrapped line and the button below need their own space. -->
          <RateNote v-if="rateDay" :date="rateDay" class="-my-1" data-testid="accounts-rate-note" />
          <span v-if="refreshFailed" role="status">· {{ t('readState.refreshFailed') }}</span>
        </div>
        <OldBalances
          v-if="summary"
          :requested="route?.query.old === '1'"
          @opened="router.replace({ path: route.path })"
        />
        <p
          v-if="summary && !amountsHidden() && unconvertible.length > 0"
          class="text-sm text-muted-foreground"
          data-testid="accounts-unconvertible"
        >
          {{ t('accounts.unconvertible', { codes: unconvertibleCodes }) }}
        </p>
        <p
          v-if="unwritten > 0"
          class="text-sm text-muted-foreground"
          data-testid="accounts-unwritten"
        >
          {{ t('accounts.unwritten', { n: unwritten }, unwritten) }}
        </p>
        <BankShares
          v-if="state === 'ready' && shares"
          :model="shares"
          :banks="banks"
          :label="label"
          @jump="jump"
        />
        <div v-else-if="state === 'loading'" class="mt-3 flex flex-col gap-3">
          <Skeleton class="h-[52px] w-full rounded-lg" />
          <Skeleton class="h-[20px] w-3/5" />
        </div>
      </header>

      <FilterChipRow
        :chips="chips"
        :aria-label="t('accounts.filter.label')"
        :clear-label="chips.length > 1 && shown.length > 0 ? t('accounts.filter.clear') : undefined"
        @remove="dropChip"
        @clear="filter = EMPTY_FILTER"
      />

      <div v-if="state === 'failed'" data-testid="accounts-error">
        <RouteError
          :title="t('accounts.error.title')"
          :action-label="t('accounts.error.retry')"
          :pending-label="t('readState.retrying')"
          :pending="retrying"
          @retry="retry"
        />
      </div>

      <div v-else-if="state === 'offline'" data-testid="accounts-offline">
        <ScreenNotice
          :title="t('accounts.offline.title')"
          :body="t('accounts.offline.body')"
          :action-label="t('accounts.offline.retry')"
          :pending-label="t('readState.retrying')"
          :pending="retrying"
          @action="retry"
        />
      </div>

      <div v-else-if="state === 'missing'" data-testid="accounts-missing">
        <ScreenNotice
          :title="t('accounts.missing.title')"
          :body="t('accounts.missing.body')"
          :action-label="t('accounts.missing.action')"
          :pending="refreshing"
          :pending-label="t('pending.updating')"
          @action="refreshAccounts"
        />
      </div>

      <!-- The shape of the list while the accounts and the rates are on their way, so nothing jumps. -->
      <div v-else-if="!summary" class="flex flex-col gap-5" data-testid="accounts-loading">
        <div v-for="i in 3" :key="i" class="flex flex-col gap-2">
          <Skeleton class="h-6 w-28" />
          <Skeleton class="h-16 w-full rounded-xl" />
        </div>
      </div>

      <div v-else-if="isEmpty" class="mt-4 text-center">
        <p class="text-lg font-semibold">
          {{ t('accounts.empty.title') }}
        </p>
        <p class="mt-1 text-sm text-muted-foreground">
          {{ t('accounts.empty.body') }}
        </p>
        <Button
          as-child
          size="lg"
          class="mt-4 h-auto min-h-11 max-w-full text-center whitespace-normal rounded-xl px-5"
        >
          <RouterLink to="/accounts/new" data-testid="accounts-add">
            {{ t('accounts.empty.cta') }}
          </RouterLink>
        </Button>
      </div>

      <!--
        Nothing left is a state of the filter, not of the wallet: it says so,
        and the way back is one tap rather than a chip at a time.
      -->
      <div
        v-else-if="filterCount > 0 && shown.length === 0"
        class="flex flex-col items-start gap-3"
        data-testid="accounts-filter-empty"
      >
        <p class="text-sm text-muted-foreground">
          {{ t('accounts.filter.empty') }}
        </p>
        <Button
          variant="outline"
          class="min-h-11 rounded-xl px-4"
          data-testid="accounts-filter-empty-reset"
          @click="filter = EMPTY_FILTER"
        >
          {{ t('accounts.filter.clear') }}
        </Button>
      </div>

      <div v-else-if="sections.length > 0" class="flex flex-col gap-5" data-testid="accounts-list">
        <section
          v-for="(section, i) in sections"
          :key="section.bank"
          :aria-labelledby="`${listId}-${i}`"
          data-testid="account-provider"
          class="flex flex-col gap-1.5"
        >
          <div class="flex flex-wrap items-baseline justify-between gap-x-3 px-3">
            <h2
              :id="`${listId}-${i}`"
              tabindex="-1"
              class="flex flex-wrap gap-x-[8px] items-center min-w-0 text-base font-medium break-words outline-none"
            >
              <span
                class="size-[12px] rounded-[4px] shrink-0 border border-card-edge bg-card-fill"
                aria-hidden="true"
                :style="cardFillStyle(banks[i]!.fill)"
              />
              <span class="min-w-0 [overflow-wrap:anywhere]">{{ banks[i]!.name }}</span>
              <span
                v-if="shares?.labels[i] !== undefined"
                class="text-sm font-normal text-muted-foreground"
                >{{ ' ' + label(shares.labels[i]!) }}</span
              >
            </h2>
            <AmountLockup
              v-if="section.total && (section.written || amountsHidden())"
              data-testid="account-provider-total"
              wrap
              class="ms-auto text-sm font-medium text-muted-foreground"
              :amount="section.total.round().toString()"
              :code="section.total.currency.code"
              :scale="section.total.currency.scale"
              :locale="amountLocale"
              :show-code="needsCode(section.total.currency.code)"
            />
          </div>
          <ul
            class="bg-surface shadow-card rounded-xl p-1"
            :class="lit === i && 'outline-2 outline-ring'"
          >
            <li v-for="row in section.rows" :key="row.id">
              <AccountRow
                :fill="colours.account(row.id)"
                :row="row"
                :needs-code="needsCode"
                :open="row.id === openId"
              />
            </li>
          </ul>
        </section>
      </div>

      <div v-if="state === 'ready' && summary && summary.archived.length > 0">
        <Button
          variant="ghost"
          size="sm"
          class="min-h-9 pointer-coarse:min-h-11"
          :aria-expanded="showArchived"
          aria-controls="archived-accounts"
          @click="showArchived = !showArchived"
        >
          {{
            showArchived
              ? t('accounts.archived.hide')
              : t('accounts.archived.show', { n: summary.archived.length })
          }}
        </Button>
        <ul
          v-if="showArchived"
          id="archived-accounts"
          class="bg-surface shadow-card mt-2 scroll-mt-32 rounded-xl p-1"
        >
          <li v-for="row in archived" :key="row.id" class="grayscale">
            <AccountRow
              :fill="colours.account(row.id)"
              :row="row"
              :needs-code="needsCode"
              :open="row.id === openId"
            />
          </li>
        </ul>
      </div>
    </section>

    <AccountsFilterSheet
      v-model:open="filterOpen"
      :filter="filter"
      :choices="choices"
      :display-code="baseCode"
      :display-scale="displayScale"
      @apply="applyFilter"
      @closed="filterButton?.$el.focus()"
    />
  </PullToRefresh>
</template>
