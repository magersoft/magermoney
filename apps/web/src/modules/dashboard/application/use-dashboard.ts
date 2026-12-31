import { computed, type ComputedRef } from 'vue';
import { useQueryClient } from '@tanstack/vue-query';
import type { AccountDto, TransferDto } from '@magermoney/contracts';
import {
  Money,
  PAY_LOOKBACK_DAYS,
  addDays,
  closeReminder,
  personalInflows,
  firstOfMonth,
  lastOfMonth,
  type CloseReminder,
  type CurrencyRegistry,
  type DatedAccount,
  type Inflow,
  type IsoDate,
  type Journals,
  type OwnTransfer,
} from '@magermoney/domain';
import {
  OLD_AFTER,
  declaredAt,
  oldestFirst,
  toAccount,
  useAccounts,
  useBalanceJournals,
  useCapitalSummary,
} from '@/modules/accounts';
import { useAssets } from '@/modules/assets';
import { useBudgets } from '@/modules/budgets';
import { useCurrencyRegistry } from '@/modules/currencies';
import { useExpenses } from '@/modules/expenses';
import { inflowsKey, useIncomeSources, useInflows } from '@/modules/income';
import { conversionRates, type RateDay, useDisplayCurrency, useRates } from '@/modules/rates';
import {
  useCapitalHistory,
  useClosableMonth,
  useMonthSavings,
  useSnapshots,
} from '@/modules/snapshots';
import { useSpendsSince } from '@/modules/spends';
import { TRANSFERS_PAGE, useTransfers } from '@/modules/transfers';
import { connectionOf } from '@/shared/api/connection';
import { planCurrencies } from '@/shared/money/plan-currencies';
import { useOldNumbers } from '@/shared/query/old-numbers';
import { useReadRegion, type ScreenState } from '@/shared/query/screen-state';
import {
  buildDashboard,
  payJournals,
  type DashboardInput,
  type DashboardModel,
} from './build-dashboard';
import { localDay, useToday } from '@/shared/dates/today';

const dated = (dto: AccountDto, registry: CurrencyRegistry): DatedAccount => {
  const at = declaredAt(dto);
  const account = toAccount(dto, registry);
  const first = dto.firstBalance;
  return {
    ...account,
    updatedOn: at === null ? null : localDay(at),
    updatedAt: at,
    /* Absent from an older answer, and then nothing is guessed about a new account. */
    first: first && {
      amount: Money.of(first.amount, account.balance.currency),
      at: first.createdAt,
    },
  };
};

/** The home screen has no data of its own (CONTEXT.md, Dashboard): it composes what the other modules already hold. */
export function useDashboard(): {
  /** The calendar and its questions share this read. Mounting a second observer
   * after a failure would restart it and put Home back into loading mid-render. */
  snapshots: ReturnType<typeof useSnapshots>;
  receipts: ComputedRef<Inflow[]>;
  model: ComputedRef<DashboardModel | undefined>;
  /** What the screen can show: the numbers, a skeleton, or why neither is coming. */
  state: ComputedRef<ScreenState>;
  retry: () => Promise<void>;
  retrying: ComputedRef<boolean>;
  /** Nothing of the person's own was ever recorded. */
  empty: ComputedRef<boolean>;
  /** The day of the oldest rate used anywhere on Home. */
  rateDate: ComputedRef<RateDay | undefined>;
  /**
   * Whether last month can be closed yet, or null when there is nothing to
   * close: no month is due, the months have not arrived, or there is no
   * active account to close one with (the server would refuse it).
   */
  reminder: ComputedRef<CloseReminder | null>;
} {
  const today = useToday();
  const capital = useCapitalSummary();
  const assets = useAssets();
  const sources = useIncomeSources();
  const expenses = useExpenses();
  const budgets = useBudgets();
  /*
   * A period starts on the day after a close and is over in a month, so while
   * it runs it began no earlier than last month; and to tell pay that came
   * early from pay that is late, the one before it is looked at too. Whole
   * months, so the list is the same one all month and is on the device.
   */
  // Read through the following month too. Its first day can arrive
  // offline, and a receipt parked then must still patch this same list.
  const client = useQueryClient();
  const connection = connectionOf(client);
  const windowFor = (day: IsoDate) => ({
    from: firstOfMonth(addDays(firstOfMonth(addDays(firstOfMonth(day), -1)), -PAY_LOOKBACK_DAYS)),
    to: lastOfMonth(addDays(lastOfMonth(day), 1)),
  });
  const span = computed(() => windowFor(today.value));
  const inflows = useInflows(() => {
    const current = span.value;
    if (connection.value !== 'online' && !client.getQueryData(inflowsKey(current))) {
      const previous = windowFor(addDays(firstOfMonth(today.value), -1));
      if (client.getQueryData(inflowsKey(previous))) return previous;
      // The old release ended at this month. Never reuse that key next month.
      const legacy = { from: current.from, to: lastOfMonth(today.value) };
      if (client.getQueryData(inflowsKey(legacy))) return legacy;
    }
    return current;
  });
  // A receipt can also explain a rise before payday. Only personal money can do that.
  const receipts = computed(() => personalInflows(sources.sources.value, inflows.inflows.value));
  const transfers = useTransfers();
  /* The period began with a close, last month at the earliest. */
  const spends = useSpendsSince(() => firstOfMonth(addDays(firstOfMonth(today.value), -1)));
  const rates = useRates();
  const registry = useCurrencyRegistry();
  const { current } = useDisplayCurrency();
  const accounts = useAccounts();
  const snapshots = useSnapshots();
  const { closable } = useClosableMonth(snapshots);
  const savings = useMonthSavings(snapshots);
  const { history: months } = useCapitalHistory(snapshots);

  /** Null when they never came, or when there are more of them than one answer holds. */
  const moved = computed<OwnTransfer[] | null>(() => {
    const list = transfers.transfers.value;
    if (!transfers.isLoaded.value) return null;
    if (
      list.length >= TRANSFERS_PAGE &&
      list.every((x) => localDay(x.occurredAt) >= span.value.from)
    )
      return null;
    const held = new Map(accounts.accounts.value.map((a) => [a.id, toAccount(a, registry.value)]));
    return list.flatMap((x: TransferDto) => {
      const from = held.get(x.fromAccountId)?.balance.currency;
      const to = held.get(x.toAccountId)?.balance.currency;
      return from && to
        ? [
            {
              fromAccountId: x.fromAccountId,
              toAccountId: x.toAccountId,
              sent: Money.of(x.amountSent, from),
              received: Money.of(x.amountReceived, to),
              on: localDay(x.occurredAt),
              createdAt: x.createdAt,
            },
          ]
        : [];
    });
  });

  /*
   * The months and the transfers hold the screen back only while their first
   * answer is on its way, so the vessel does not empty in front of the person.
   * Ones that failed or wait for a connection leave the plan without a fact,
   * and Home is never held back by them.
   *
   * A new balance, or that there are Spends at all, may be news from another
   * device, after the numbers are on the screen: they stand as they were until
   * the list is here, and the shell says that they are being read anew.
   */
  const known = computed<DashboardInput | undefined>((shown) =>
    snapshots.isLoading.value ||
    transfers.isLoading.value ||
    !assets.isLoaded.value ||
    !sources.isLoaded.value ||
    !expenses.isLoaded.value ||
    !budgets.isLoaded.value ||
    !inflows.isLoaded.value
      ? undefined
      : spends.isLoading.value
        ? shown
        : {
            capital: capital.summary.value,
            accounts: accounts.accounts.value.map((a) => dated(a, registry.value)),
            assets: assets.assets.value,
            sources: sources.sources.value,
            expenses: expenses.expenses.value,
            budgets: budgets.budgets.value,
            inflows: receipts.value,
            transfers: moved.value,
            spends: spends.spends.value,
            snapshots: snapshots.isLoaded.value ? snapshots.snapshots.value : null,
            table: rates.table.value,
            registry: registry.value,
            display: current.value,
            today: today.value,
            oldAfter: OLD_AFTER,
            savings: savings.months.value,
            months: months.value ?? [],
          },
  );
  useOldNumbers(() => known.value !== undefined && spends.isLoading.value);
  /*
   * Asked for only in the days before a pay day, when a balance has just been
   * written. Home waits for none of them: without them it says less, not wrong.
   */
  const wanted = computed(() => (known.value ? payJournals(known.value) : []));
  const read = useBalanceJournals(wanted);
  const journals = computed<Journals | undefined>(() => {
    if (read.isLoading.value || read.isError.value) return undefined;
    const currencies = new Map(known.value?.accounts.map((a) => [a.id, a.balance.currency]));
    return new Map(
      wanted.value.map((id, i) => [
        id,
        oldestFirst(read.journals.value[i] ?? []).map((e) => ({
          amount: Money.of(e.amount, currencies.get(id)!),
          on: localDay(e.recordedAt),
          at: e.recordedAt,
          /* What a Spend took, or gave back when it was deleted, is no balance the person wrote. */
          byHand: e.origin === 'manual' && !e.bySpend,
        })),
      ]),
    );
  });
  const model = computed(
    () => known.value && buildDashboard({ ...known.value, journals: journals.value }),
  );
  /* Every number here is derived from all of these at once, so one that is
   * missing makes the whole screen wrong rather than incomplete. */
  const isError = computed(
    () =>
      capital.isError.value ||
      assets.isError.value ||
      sources.isError.value ||
      expenses.isError.value ||
      budgets.isError.value ||
      inflows.isError.value,
  );

  return {
    model,
    snapshots,
    receipts,
    ...useReadRegion({ ready: () => model.value !== undefined, failed: () => isError.value }),
    // No figure, sign or balance determines what the person sees under the mask.
    empty: computed(
      () =>
        accounts.accounts.value.length === 0 &&
        assets.assets.value.length === 0 &&
        sources.sources.value.length === 0 &&
        expenses.expenses.value.length === 0 &&
        budgets.budgets.value.length === 0 &&
        inflows.inflows.value.length === 0 &&
        snapshots.snapshots.value.length === 0,
    ),
    rateDate: computed(
      () =>
        conversionRates(
          rates.rows.value,
          [
            ...accounts.accounts.value
              .filter((a) => a.archivedAt === null && a.balance !== null)
              .map((a) => a.currency),
            ...assets.assets.value.flatMap((a) =>
              a.countsInTotal && !a.archived && a.value ? [a.value.currency.code] : [],
            ),
            ...planCurrencies(
              sources.sources.value,
              expenses.expenses.value,
              budgets.budgets.value,
              today.value,
            ),
            /* The charges the money on the accounts is set against, the ones that begin later too. */
            ...(model.value?.progress.kind === 'fact'
              ? model.value.calendar.flatMap((day) =>
                  day.events.filter((e) => e.kind === 'expense').map((e) => e.amount.currency.code),
                )
              : []),
          ],
          current.value,
        )[0],
    ),
    /*
     * The window above holds every receipt the reminder matches: pay due from
     * the 1st to the 10th, up to five days early. Lists still on their way are
     * not empty ones: sources not yet here would read "ready", receipts not yet
     * here "waiting". Until every list has answered there is no reminder, and
     * it never holds Home back.
     */
    reminder: computed(() =>
      sources.isLoaded.value &&
      inflows.isLoaded.value &&
      accounts.accounts.value.some((a) => a.archivedAt === null)
        ? closeReminder({
            closable: closable.value,
            sources: sources.sources.value,
            inflows: receipts.value,
            today: today.value,
          })
        : null,
    ),
  };
}
