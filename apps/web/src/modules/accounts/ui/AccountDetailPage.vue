<script setup lang="ts">
import { bankColours } from '../domain/bank-colours';
/**
 * One account. Its head is the card grown to the size of the screen, and under
 * it the relief of the last twelve months (`AccountHero`); reading a month there is the
 * same choice as the period button's, and everything below reads that month: the
 * operations by day, then what the month did to the balance.
 *
 * Three things the reference never had to answer.
 *
 * It breaks its ring down by spending category; an account has none. What an
 * account's month is made of is where its movements came from — a transfer, an
 * inflow, or the owner writing the balance down — so that is what the ring
 * splits. The figure in its gap is the change of the balance, the one number of
 * the month a bank would show too: the slices' own sum, what came in and went
 * out added together, is money nobody has ever had. A month of one origin gets
 * no ring, because a ring of one slice is a picture of nothing.
 *
 * Balances are declared, not computed (CONTEXT.md), so an «operation» here is
 * the difference between one entry and the one before it. The entry is still
 * the thing that can be edited, and only while it is the newest and a person
 * wrote it — which is why the newest manual row, and only it, is a button.
 * An entry that says the same balance again moved nothing: it is told as a
 * confirmation with no amount, and several in a row take one line.
 *
 * The journal stays in the account currency. Only the current balance in
 * the hero has an equivalent in the display currency.
 *
 * Whether the account sits on the Home screen is answered here rather than in
 * the form, next to the menu: it is a thing you change while looking at the
 * account, not a setting you open an editor to reach.
 */
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch, watchEffect } from 'vue';
import { PencilIcon, StarIcon } from '@lucide/vue';
import { useAccountDetailWords } from './account-detail-words';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';
import { useRoute, useRouter } from 'vue-router';
import type { AccountDto, BalanceEntryDto } from '@magermoney/contracts';
import { addDays, firstOfMonth } from '@magermoney/domain';
import {
  type AmountLocale,
  AmountLockup,
  type AmountVariant,
  Button,
  DonutChart,
  type DonutSegment,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  type FilterChipItem,
  FilterChipRow,
  PullToRefresh,
  Skeleton,
  SkeletonLine,
  SkeletonRows,
  StatTile,
  TransactionRow,
  amountsHidden,
  formatAmountLockup,
  lockupLabel,
  revealFirst,
  untilNextSheet,
  useToast,
} from '@magermoney/ui';
import { useCurrencies } from '@/modules/currencies';
import { useRefreshRates } from '@/modules/rates';
import { TransferSheet, useTransfers } from '@/modules/transfers';
import { deleteErrorKeyFor, errorKeyFor, staysFor } from '@/shared/api/error-messages';
import { usePageAction, useRecordTitle } from '@/shared/layout/page-bar';
import DayRail from '@/shared/dates/DayRail.vue';
import { useScreenRefresh } from '@/shared/query/use-screen-refresh';
import {
  formatDay,
  formatMonth,
  formatMonthIn,
  formatTime,
  type DateLocale,
} from '@/shared/dates/format';
import { DeleteQuestion, useDeleteQuestion, useDeletionEnd, useOneWrite } from '@/shared/forms';
import {
  accountPeriod,
  firstDays,
  foldConfirmations,
  movementDays,
  type AccountMovement,
  type MovementOrigin,
} from '../application/account-period';
import { accountYear } from '../application/account-year';
import { isStated } from '../application/optimistic-balances';
import {
  ACCOUNTS_KEY,
  balancesKey,
  useAccounts,
  useLastSeenAccount,
} from '../application/use-accounts';
import { useGoalRecords } from '@/modules/goals';
import { goalPriority } from '@magermoney/domain';
import { RouterLink } from 'vue-router';
import { useAccountBalances } from '../application/use-account-balances';
import {
  useArchiveAccount,
  useDeleteAccount,
  useUpdateAccount,
} from '../application/use-account-mutations';
import AccountHero from './AccountHero.vue';
import PeriodSheet from './PeriodSheet.vue';
import RecordBalanceSheet from './RecordBalanceSheet.vue';
import { todayIso } from '@/shared/dates/today';
import { useSpendWords } from '@/shared/words/spend-words';

/** What each slice of the ring, and each row under it, is called. */
const ORIGIN_KEYS: Record<MovementOrigin, string> = {
  manual: 'accounts.origin.manual',
  transfer: 'accounts.origin.transfer',
  inflow: 'accounts.origin.inflow',
  spend: 'spends.entry.all',
};

const { accountId, leads = true } = defineProps<{
  accountId: string;
  /** Whether the account names the screen: it was chosen, and does not just stand open beside the list. */
  leads?: boolean;
}>();
/** A sheet or a question is open over the account: it may not be taken off the screen under it. */
const busy = defineModel<boolean>('busy', { default: false });

const router = useRouter();
const route = useRoute();
useSpendWords();
const { t, locale } = useAccountDetailWords();
const { toast } = useToast();
const id = computed(() => accountId);
const { accounts } = useAccounts();
const colours = computed(() => bankColours(accounts.value));

const balanceOpen = ref(false);
const transferOpen = ref(false);
const periodOpen = ref(false);
const question = useDeleteQuestion<AccountDto>();
const covered = computed(
  () => balanceOpen.value || transferOpen.value || periodOpen.value || question.open.value,
);
/* Deleted elsewhere, the account stays under an open sheet for as long as the sheet is open. */
const { account: seen, gone } = useLastSeenAccount(id);
const account = computed(() => (gone.value && !covered.value ? undefined : seen.value));
const { dtos: goals } = useGoalRecords(
  () => !!(account.value?.goalIds?.length || account.value?.goalId),
);
const goalNames = computed(() => {
  const row = account.value;
  if (!row) return [];
  const ids = row.goalIds ?? (row.goalId ? [row.goalId] : []);
  return goals.value.filter((g) => !g.archivedAt && ids.includes(g.id)).sort(goalPriority);
});
const { state, retry, retrying } = useReadRegion({
  keys: () => [ACCOUNTS_KEY],
  has: () => account.value !== undefined,
});

useRecordTitle(
  () => (leads ? account.value?.name : null),
  () => (leads ? t('accounts.detailTitle') : null),
);
const writes = useOneWrite<'pin' | 'archive' | 'delete'>();
/*
 * Editing was the first line of the menu, which is a long way round for the
 * one thing you open an account to change. It is the bar's action now; the
 * menu keeps what is rarer or destructive.
 */
usePageAction(() =>
  account.value
    ? {
        label: t('accounts.detail.edit'),
        icon: PencilIcon,
        onSelect: () => void router.push(`/accounts/${account.value!.id}/edit`),
        disabled: writes.busy.value,
        testid: 'account-edit',
      }
    : null,
);
const currencies = useCurrencies();
const uiLocale = computed(() => locale.value as DateLocale);
const amountLocale = computed(() => locale.value as AmountLocale);
/** The account's own currency decides how many digits belong on screen; the stored amount keeps all of them. */
const currency = computed(() => currencies.value.find((c) => c.code === account.value?.currency));
const scale = computed(() => currency.value?.scale ?? 2);
const { entries } = useAccountBalances(id);
const {
  state: journalState,
  retry: journalRetry,
  retrying: journalRetrying,
} = useReadRegion({ keys: () => [balancesKey(id.value)] });
const journalFailed = computed(() => hasReadProblem(journalState.value));
const isLoading = computed(() => journalState.value === 'loading');
const { setArchived } = useArchiveAccount();
const { remove } = useDeleteAccount();
const { update } = useUpdateAccount();

/*
 * The account, its journal and the share each origin holds all come from
 * queries this screen is observing, so the gesture reloads them together; the
 * rates go first because the period figures are shown converted.
 */
const { refresh: refreshRates } = useRefreshRates();
const { refresh, isPending: refreshing } = useScreenRefresh(refreshRates);
async function refreshAccount() {
  if (!(await refresh())) toast(t('rates.refreshFailed'));
}

const editing = ref<BalanceEntryDto | undefined>();
watchEffect(() => {
  busy.value = covered.value;
});
onBeforeUnmount(() => (busy.value = false));

/* The month being read, as its first day. The screen opens on the current one. */
const thisMonth = computed(() => firstOfMonth(todayIso()));
const month = ref(thisMonth.value);
/* Left open over the end of a month, the page of now goes on being the page of now. */
watch(thisMonth, (now, was) => {
  if (month.value === was) month.value = now;
});
/** The slice picked in the ring, which narrows the list under it. */
const origin = ref<MovementOrigin | null>(null);

const period = computed(() => accountPeriod(entries.value, month.value));
/* The month before, read the same way: the tiles name it beside their own. */
const previous = computed(() =>
  accountPeriod(entries.value, addDays(firstOfMonth(month.value), -1)),
);
/*
 * The twelve months up to now. A month picked in the calendar from before them
 * brings its own twelve, so the one being read is always in the relief.
 */
const year = computed(() => {
  const recent = accountYear(entries.value, thisMonth.value);
  return month.value < recent[0]!.month ? accountYear(entries.value, month.value) : recent;
});
/* That a balance had not changed is a fact about its amount: while those are hidden, it is a line like any other. */
const told = computed(() =>
  amountsHidden() ? period.value.days : foldConfirmations(period.value.days),
);
const days = computed(() => movementDays({ days: told.value }, origin.value));
const monthLabel = computed(() => formatMonth(month.value, uiLocale.value));

const segments = computed<DonutSegment[]>(() =>
  period.value.byOrigin.map((slice) => ({
    id: slice.origin,
    label: t(ORIGIN_KEYS[slice.origin]),
    value: slice.value,
    amount: slice.amount,
  })),
);

/*
 * A chip is a filter that is *on*: the month appears only once it is not the
 * one the screen opens on, so the row is empty on arrival rather than carrying
 * a filter nobody set.
 */
const chips = computed<FilterChipItem[]>(() => {
  const list: FilterChipItem[] = [];
  if (month.value !== thisMonth.value)
    list.push({
      id: 'month',
      label: monthLabel.value,
      removeLabel: t('accounts.period.remove', { period: monthLabel.value }),
    });
  if (origin.value) {
    const label = t(ORIGIN_KEYS[origin.value]);
    list.push({
      id: 'origin',
      label,
      removeLabel: t('accounts.origin.remove', { origin: label }),
    });
  }
  return list;
});

const written = (amount: string) =>
  lockupLabel(
    formatAmountLockup(amount, {
      code: account.value?.currency ?? '',
      locale: amountLocale.value,
      scale: scale.value,
    }),
  );
const balances = computed(() =>
  t('accounts.detail.balances', {
    from: written(period.value.opening),
    to: written(period.value.closing),
  }),
);
/** The same figure a month earlier, in words; nothing when nothing moved then. */
const lastMonth = (amount: string) =>
  previous.value.count === 0
    ? undefined
    : t('accounts.detail.before', {
        amount: written(amount),
        month: formatMonthIn(previous.value.from, uiLocale.value),
      });

/** How many operations a month opens with; the rest are a tap away. */
const FIRST = 5;
const all = ref(false);
const shownDays = computed(() => (all.value ? days.value : firstDays(days.value, FIRST)));
const count = computed(() => days.value.reduce((n, d) => n + d.movements.length, 0));
watch([month, origin], () => (all.value = false));

/*
 * A transfer is told by the account on its other side. The entry carries only
 * the transfer's id, so the name comes from the transfers themselves; one that
 * has not arrived, or is older than the list goes back, stays a plain «Перевод».
 */
const { transfers } = useTransfers(id);
const accountName = (accountId: string) => accounts.value.find((a) => a.id === accountId)?.name;
const otherSide = computed(
  () =>
    new Map(
      transfers.value.flatMap((x) => {
        const out = x.fromAccountId === id.value;
        const name = accountName(out ? x.toAccountId : x.fromAccountId);
        return name
          ? [[x.id, t(out ? 'accounts.origin.to' : 'accounts.origin.from', { name })]]
          : [];
      }),
    ),
);
const confirmedLine = ({ times, first }: { times: number; first: string }, last: string) => {
  const said = t('accounts.origin.confirmedTimes', { n: times }, times);
  return first === last
    ? said
    : t('accounts.origin.confirmedSince', { times: said, date: formatDay(first, uiLocale.value) });
};
function naming(m: AccountMovement): { title: string; category?: string } {
  if (m.confirmed) {
    const title = t('accounts.origin.confirmed');
    if (m.note) return { title: m.note, category: title };
    return m.confirmed.times > 1
      ? { title, category: confirmedLine(m.confirmed, m.day) }
      : { title };
  }
  if (m.spend) return { title: t(`spends.entry.${m.spend.is}`) };
  const from = t(ORIGIN_KEYS[m.origin]);
  const transferId = entryOf(m.id)?.transferId;
  const other = transferId ? otherSide.value.get(transferId) : undefined;
  /* The owner's own words may hold an amount, so they are hidden with the amounts. */
  const note = amountsHidden() ? null : m.note;
  if (other) return { title: other, category: note ?? from };
  return note ? { title: note, category: from } : { title: from };
}

/** A transfer is still the person's own money, so it is ink; what came in is green as on every screen. */
const variantOf = ({ origin }: AccountMovement): AmountVariant =>
  origin === 'inflow' ? 'in' : origin === 'transfer' ? 'transfer' : 'change';
/** A day of transfers alone adds up to one more transfer. A balance confirmed that day moved nothing. */
const totalOf = (movements: AccountMovement[]): AmountVariant =>
  movements.every((m) => m.confirmed || m.origin === 'transfer') ? 'transfer' : 'change';

/** Newest first, so the head of the journal is the entry that may still be edited. */
const latestManualId = computed(() => {
  const [newest] = entries.value;
  return newest && isStated(newest) ? newest.id : null;
});
/** What a row leads to: the newest balance to its sheet, a Spend to its form, where it is corrected. */
function leading(m: AccountMovement) {
  if (m.spend?.id) return { as: RouterLink, href: `/plan/spends/${m.spend.id}/edit` };
  return m.id === latestManualId.value
    ? { as: 'button', type: 'button', onClick: () => openRecord(entryOf(m.id)) }
    : {};
}
const entryOf = (entryId: string) => entries.value.find((e) => e.id === entryId);

function dropChip(chipId: string) {
  if (chipId === 'month') month.value = thisMonth.value;
  else origin.value = null;
}
function applyMonth(picked: string) {
  month.value = firstOfMonth(picked);
  periodOpen.value = false;
}
/** The ring hands back `null` when the slice that was on is picked again. */
function pickSlice(sliceId: string | null) {
  origin.value = sliceId as MovementOrigin | null;
}

/*
 * A closed sheet gives focus back to what had it. That is the button of a new
 * balance even where the press came from the empty journal, whose own button
 * goes with the first entry, and in Safari, which gives no button focus for a
 * press. An entry that was deleted leaves nothing to go back to either.
 */
const recordButton = useTemplateRef<{ $el: HTMLElement }>('recordButton');
const toRecordButton = () => recordButton.value?.$el.focus({ preventScroll: true });
function openRecord(entry?: BalanceEntryDto) {
  editing.value = entry;
  if (!entry) toRecordButton();
  balanceOpen.value = true;
}
/* «Undo» of a balance was refused for its Spends: the button there leads to the correction (`correct`). */
watch(
  [() => route?.query.correct, latestManualId],
  ([asked, latest]) => {
    if (!asked || asked !== latest) return;
    void router.replace({ query: {} });
    openRecord(entryOf(asked));
  },
  { immediate: true },
);
watch(balanceOpen, async (open) => {
  if (open) return;
  await nextTick();
  setTimeout(() => document.activeElement === document.body && toRecordButton());
});
const notSaved = (e: unknown) => toast(() => t(errorKeyFor(e, 'accounts.form.saveFailed')));
async function togglePin() {
  const seen = account.value;
  if (!seen) return;
  const send = async () => {
    const outcome = await update(seen.id, { isPinned: !seen.isPinned }, seen);
    if (outcome === 'parked') untilNextSheet(toast(t('offline.saved')));
  };
  await writes.run('pin', send, { failed: notSaved });
}
/* Both change what there is in all, so both ask to show amounts first. */
async function archive() {
  const seen = account.value;
  if (writes.busy.value || !seen || !revealFirst()) return;
  await writes.run('archive', () => setArchived(seen, seen.archivedAt === null), {
    failed: notSaved,
  });
}
const deletion = useDeletionEnd('account', () => router.replace('/accounts'));
async function del(record: AccountDto) {
  await writes.run('delete', () =>
    deletion(() => remove(record), {
      failed(e) {
        if (question.askAgain(e)) return () => {};
        const key = () => deleteErrorKeyFor(e, 'offline.deleteFailed');
        const said = toast(() => t(key()), staysFor(key()));
        return () => toast.dismiss(said);
      },
    }),
  );
}
</script>

<template>
  <PullToRefresh
    :refreshing="refreshing"
    :busy-label="t('a11y.refreshing')"
    @refresh="refreshAccount"
  >
    <section v-if="account" class="@container flex flex-col gap-6 pb-8">
      <AccountHero
        v-model:month="month"
        :fill="colours.account(account.id)"
        :account="account"
        :heading="leads ? 'h1' : 'h2'"
        :scale="scale"
        :months="journalFailed || isLoading ? [] : year"
        :loading="isLoading"
        :opening="period.opening"
        :change="period.net"
      >
        <template #actions>
          <!--
          The star answers one question and answers it in place, so it is a
          button of its own rather than a fifth line in the menu: a toggle
          behind a menu cannot show its own state, and this one's whole job is
          to. `aria-pressed` carries the state, the label names the action — the
          way the rest of the screen's icon buttons are written.
        -->
          <Button
            variant="ghost"
            size="icon"
            class="size-11 hover:bg-black/10 hover:text-current focus-visible:ring-current"
            :aria-pressed="account.isPinned"
            :aria-label="account.isPinned ? t('accounts.detail.unpin') : t('accounts.detail.pin')"
            :disabled="writes.busy.value"
            :pending="writes.is('pin')"
            :pending-label="t('pending.saving')"
            data-testid="account-pin"
            @click="togglePin"
          >
            <!--
            Filled when it is on, hollow when it is not: the fill is the state.
          -->
            <StarIcon :size="20" :class="account.isPinned ? 'fill-current' : ''" />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger as-child :disabled="writes.busy.value">
              <Button
                variant="ghost"
                size="icon"
                class="size-11 hover:bg-black/10 hover:text-current focus-visible:ring-current"
                :aria-label="t('accounts.detail.menu')"
                :disabled="writes.busy.value"
                :pending="writes.is('delete') || writes.is('archive')"
                :pending-label="t(writes.is('delete') ? 'pending.deleting' : 'pending.saving')"
                data-testid="account-menu"
              >
                <span aria-hidden="true">⋯</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem @select="archive">
                {{
                  account.archivedAt ? t('accounts.detail.unarchive') : t('accounts.detail.archive')
                }}
              </DropdownMenuItem>
              <DropdownMenuItem
                @select="router.push({ path: '/transfers', query: { accountId: account.id } })"
              >
                {{ t('accounts.detail.transfers') }}
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" @select="question.ask(account)">
                {{ t('accounts.detail.delete') }}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </template>
      </AccountHero>
      <nav
        v-if="goalNames.length"
        :aria-label="t('goals.title')"
        class="flex flex-wrap items-center gap-x-4 text-sm"
        data-testid="account-goals"
      >
        <span class="text-muted-foreground">{{ t('goals.title') }}</span>
        <RouterLink
          v-for="g in goalNames"
          :key="g.id"
          :to="{ name: 'goal', params: { id: g.id } }"
          class="inline-flex min-h-11 items-center underline underline-offset-4 wrap-anywhere"
        >
          {{ g.name }}
        </RouterLink>
      </nav>

      <div
        class="grid grid-cols-[minmax(0,1fr)] gap-6 @2xl:grid-cols-2 @2xl:items-start @2xl:gap-8"
      >
        <div class="flex flex-col gap-6">
          <div class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8.25rem),1fr))] gap-2">
            <Button
              ref="recordButton"
              size="lg"
              class="h-auto min-h-11 whitespace-normal"
              :disabled="writes.busy.value"
              data-testid="account-record"
              @click="openRecord()"
            >
              {{ t('accounts.detail.recordBalance') }}
            </Button>
            <Button
              size="lg"
              variant="outline"
              class="h-auto min-h-11 whitespace-normal"
              :disabled="writes.busy.value"
              data-testid="account-transfer"
              @click="transferOpen = true"
            >
              {{ t('accounts.detail.transfer') }}
            </Button>
          </div>

          <!--
      Everything from here to the details is read off the journal, so a journal
      that did not arrive takes all of it away and says so once: no month to
      pick, no operations or ring reading zero, and no «no balances yet» over an
      account that has them. The card above came with the account list and
      stays. The retry stays in the journal until its response arrives.
    -->
          <section
            v-if="journalFailed"
            role="alert"
            class="bg-surface shadow-card flex flex-col items-start gap-2 rounded-xl p-4"
            data-testid="account-journal-error"
          >
            <p class="text-sm font-medium">
              {{
                journalState === 'offline'
                  ? t('readState.offline')
                  : t('accounts.detail.journalFailed')
              }}
            </p>
            <p v-if="journalState !== 'offline'" class="text-muted-foreground text-sm">
              {{ t('accounts.detail.journalFailedBody') }}
            </p>
            <Button
              size="sm"
              variant="outline"
              class="mt-1 min-h-11 rounded-xl px-4"
              data-testid="account-journal-retry"
              :pending="journalRetrying"
              :pending-label="t('readState.retrying')"
              reserve
              @click="journalRetry"
            >
              {{ t('accounts.detail.journalRetry') }}
            </Button>
          </section>

          <section v-if="!journalFailed" class="flex flex-col gap-3">
            <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <h2 class="text-base font-medium">
                {{ t('accounts.detail.operations') }}
              </h2>
              <!-- The period is stated where it is changed, so the button is the month itself. -->
              <Button
                variant="outline"
                size="sm"
                class="min-h-11 rounded-full px-4"
                :aria-label="t('accounts.period.change', { period: monthLabel })"
                data-testid="account-period-open"
                @click="periodOpen = true"
              >
                {{ monthLabel }}
              </Button>
            </div>

            <FilterChipRow
              :chips="chips"
              :aria-label="t('accounts.detail.filters')"
              data-testid="account-filters"
              @remove="dropChip"
            />

            <SkeletonRows v-if="isLoading" lead="day" :rows="2" />

            <!--
              An account with no journal at all is a different screen from a quiet month. Not while
              amounts are hidden: that nobody wrote a balance is then said nowhere, as in the list.
            -->
            <div
              v-else-if="entries.length === 0 && !amountsHidden()"
              class="bg-surface shadow-card flex flex-col items-start gap-2 rounded-xl p-4"
              data-testid="account-no-history"
            >
              <p class="text-sm font-medium">
                {{ t('accounts.detail.noHistory') }}
              </p>
              <p class="text-muted-foreground text-sm">
                {{ t('accounts.detail.noHistoryBody') }}
              </p>
              <Button size="sm" class="mt-1 min-h-11 rounded-xl px-4" @click="openRecord()">
                {{ t('accounts.detail.recordBalance') }}
              </Button>
            </div>

            <div
              v-else-if="days.length === 0"
              class="bg-surface shadow-card flex flex-col items-start gap-2 rounded-xl p-4"
              data-testid="account-empty-period"
            >
              <p class="text-sm font-medium">
                {{ origin ? t('accounts.detail.emptySlice') : t('accounts.detail.emptyPeriod') }}
              </p>
              <Button
                v-if="origin || month !== thisMonth"
                variant="ghost"
                size="sm"
                class="min-h-11 px-2"
                data-testid="account-reset-filters"
                @click="
                  origin = null;
                  month = thisMonth;
                "
              >
                {{ t('accounts.detail.resetFilters') }}
              </Button>
            </div>

            <ul v-else class="bg-surface shadow-card flex flex-col gap-1 rounded-xl p-2">
              <DayRail
                v-for="day in shownDays"
                :key="day.day"
                :day="day.day"
                :data-testid="`account-day-${day.day}`"
              >
                <!-- One operation is its own total; two are worth adding up. -->
                <li
                  v-if="day.movements.filter((m) => !m.confirmed).length > 1"
                  class="flex min-h-9 flex-wrap items-center justify-between gap-x-3 px-[8px] text-sm text-muted-foreground"
                  data-testid="account-day-total"
                >
                  {{ t('accounts.detail.dayTotal') }}
                  <AmountLockup
                    wrap
                    class="ms-auto"
                    :amount="day.subtotal"
                    :code="account.currency"
                    :scale="scale"
                    :locale="amountLocale"
                    :variant="totalOf(day.movements)"
                  />
                </li>
                <li v-for="m in day.movements" :key="m.id">
                  <!--
                  The entry behind a movement can be edited only while it is the
                  newest and a person wrote it, and a Spend in its own form;
                  every other row is a record, and a record that looked tappable
                  would be a promise the screen cannot keep.
                -->
                  <TransactionRow
                    v-bind="{ ...leading(m), ...naming(m) }"
                    :amount="m.confirmed ? undefined : m.delta"
                    :code="account.currency"
                    :scale="scale"
                    :locale="amountLocale"
                    :variant="variantOf(m)"
                    :time="formatTime(m.recordedAt, uiLocale)"
                    :data-testid="`balance-entry-${m.id}`"
                  />
                </li>
              </DayRail>
              <li v-if="days.length > shownDays.length">
                <Button
                  variant="ghost"
                  class="min-h-11 w-full text-accent-foreground"
                  data-testid="account-operations-more"
                  @click="all = true"
                >
                  {{ t('accounts.detail.more', { n: count }) }}
                </Button>
              </li>
            </ul>
          </section>
        </div>
        <div class="flex flex-col gap-6">
          <section v-if="!journalFailed" class="flex flex-col gap-3">
            <!-- Under a list nobody knows the length of yet: a heading there already would jump. -->
            <SkeletonLine v-if="isLoading" size="base" class="my-2.5 w-44" />
            <h2 v-else class="flex min-h-11 items-center text-base font-medium">
              {{ t('accounts.detail.change') }}
            </h2>
            <!--
        The overview keeps its shape while the journal is on its way: tiles and
        a ring reading zero would be a month that looks empty and then is not.
      -->
            <template v-if="isLoading">
              <div class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8.25rem),1fr))] gap-3">
                <Skeleton v-for="i in 2" :key="i" class="h-20 w-full rounded-xl" />
              </div>
              <Skeleton class="h-72 w-full rounded-xl" />
            </template>

            <div
              v-else
              class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8.25rem),1fr))] gap-3"
            >
              <StatTile
                data-testid="account-incoming"
                :label="t('accounts.detail.incoming')"
                :amount="period.incoming"
                variant="in"
                :code="account.currency"
                :scale="scale"
                :locale="amountLocale"
                :note="lastMonth(previous.incoming)"
              />
              <StatTile
                data-testid="account-outgoing"
                :label="t('accounts.detail.outgoing')"
                :amount="period.outgoing"
                variant="out"
                :code="account.currency"
                :scale="scale"
                :locale="amountLocale"
                :note="lastMonth(previous.outgoing)"
              />
            </div>

            <!-- By kinds and not by what is left to draw: while amounts are hidden the ring's place may not say that an operation changed nothing. -->
            <div
              v-if="!isLoading && period.kinds > 1"
              class="bg-surface shadow-card rounded-xl p-4"
            >
              <DonutChart
                data-testid="account-donut"
                :label="t('accounts.detail.change')"
                :amount="period.net"
                variant="change"
                :code="account.currency"
                :scale="scale"
                :locale="amountLocale"
                :segments="segments"
                :period="monthLabel"
                :caption="balances"
                :active-id="origin"
                :legend-label="t('accounts.detail.change')"
                @update:active-id="pickSlice"
              />
            </div>
          </section>

          <!-- What the card is known by stands in the head; here is only what the owner wrote. -->
          <section v-if="account.note && !amountsHidden()" class="flex flex-col gap-2">
            <h2 class="text-base font-medium">
              {{ t('accounts.detail.note') }}
            </h2>
            <p class="text-sm whitespace-pre-wrap text-muted-foreground">
              {{ account.note }}
            </p>
          </section>
        </div>
      </div>

      <RecordBalanceSheet v-model:open="balanceOpen" :account-id="account.id" :entry="editing" />
      <TransferSheet v-model:open="transferOpen" :from-account-id="account.id" />
      <PeriodSheet
        v-model:open="periodOpen"
        :month="month"
        :latest="thisMonth"
        @apply="applyMonth"
      />

      <DeleteQuestion
        :question="question"
        :title="t('accounts.detail.deleteTitle')"
        :body="t('accounts.detail.deleteBody')"
        :confirm="t('accounts.detail.deleteConfirm')"
        :cancel="t('accounts.detail.cancel')"
        :names="['name', 'balance']"
        testid="account-delete"
        @confirm="del"
      />
    </section>
    <ReadProblem
      v-else-if="hasReadProblem(state)"
      :state="state"
      :title="t('readState.account')"
      :pending="retrying"
      @retry="retry"
    />
    <!-- The card, the year, the two buttons and the first operations. -->
    <div v-else-if="state === 'loading'" class="flex flex-col gap-6" aria-hidden="true">
      <div class="flex flex-col gap-3 md:gap-5">
        <Skeleton
          class="-mx-4 -mt-[var(--rise,1.5rem)] h-40 max-w-none rounded-none rounded-b-2xl md:mx-0 md:mt-0 md:rounded-2xl"
        />
        <SkeletonLine size="base" class="my-2.5 w-40" />
        <Skeleton class="h-[150px] w-full rounded-xl md:h-[200px] lg:h-[220px]" />
      </div>
      <div class="grid grid-cols-2 gap-2">
        <Skeleton class="h-11 rounded-lg" />
        <Skeleton class="h-11 rounded-lg" />
      </div>
      <SkeletonRows title lead="day" />
    </div>
    <p v-else class="mt-10 text-center text-sm text-muted-foreground">
      {{ t('readState.accountNotFound') }}
    </p>
  </PullToRefresh>
</template>
