import type { ListedSpend } from './queued-purchases';
import type { BudgetDto } from '@magermoney/contracts';
import {
  Money,
  budgetPeriod,
  budgetSpending,
  daysBetween,
  isInBudgetPeriod,
  type Budget,
  type BudgetPeriod,
  type BudgetSpending,
  type CurrencyRegistry,
  type IsoDate,
  type RateTable,
  type Snapshot,
  type SpendUnderBudget,
} from '@magermoney/domain';
import { summariseBudgets, toBudget } from '@/modules/budgets';

export interface BudgetTabInput {
  budgets: readonly BudgetDto[];
  /** The Spends of the period, and older ones among them. Null when nobody knows. */
  spends: readonly ListedSpend[] | null;
  /** Null when nobody knows the closes, and with them since when a limit is counted. */
  snapshots: readonly Snapshot[] | null;
  table: RateTable | undefined;
  registry: CurrencyRegistry;
  /** Code of the currency the sums are shown in. */
  display: string;
  today: IsoDate;
}

export interface BudgetLine {
  budget: Budget;
  /** Null while the Spends are not known: the limit alone is told. */
  spending: BudgetSpending | null;
}

export interface BudgetTab {
  pending: Set<string | null>;
  /** Null while the closes are not known: then no sum and no day is told. */
  period: (BudgetPeriod & { recordedFrom: IsoDate; looseFrom: IsoDate }) | null;
  /** How long the period has run, today included. */
  days: number;
  /** Whether anybody knows what was recorded. Without it only the limits are told. */
  known: boolean;
  /** The active ones, the largest limit first, one with no rate last. */
  lines: BudgetLine[];
  later: Budget[];
  ended: Budget[];
  /** Over the active ones the rates can price. Null without any, or without the Spends. */
  left: Money | null;
  /** What was recorded in the period under any Budget, an ended one too. */
  recorded: Money | null;
  /** Recorded in the period without a Budget. Null when nobody knows, or no rate can price it. */
  loose: Money | null;
  /** What the rates cannot price: the names of Budgets, then the currencies of Spends. */
  unpriced: string[];
  /** The currencies the sums above were converted from. */
  codes: string[];
}

/** One Spend as its Budget knows it. An amount under a Budget that is gone from the list has no currency here. */
export function underBudget(
  { budgetId, budgetAmount, spentOn, createdAt }: ListedSpend,
  budget: Pick<Budget, 'monthlyLimit'> | undefined,
): SpendUnderBudget {
  const known = budgetAmount !== null && budget !== undefined;
  return {
    budgetId: known ? budgetId : null,
    budgetAmount: known ? Money.of(budgetAmount, budget.monthlyLimit.currency) : null,
    spentOn,
    createdAt,
  };
}

/** Pure: the Budgets tab of the Plan. Undefined while the rates or the display currency are missing. */
export function buildBudgetTab(input: BudgetTabInput): BudgetTab | undefined {
  const { spends, snapshots, table, registry, display, today } = input;
  const summary = summariseBudgets(input.budgets, table, registry, display, today);
  const currency = registry.get(display);
  if (!summary || !table || currency.isErr()) return undefined;

  const period = snapshots && budgetPeriod(snapshots, today);
  const all = new Map(input.budgets.map((dto) => [dto.id, toBudget(dto, registry)]));
  const counted = spends && period && { spends, period };
  const under = counted?.spends.map((s) => underBudget(s, all.get(s.budgetId ?? '')));
  const pending = new Set(spends?.filter((s) => s.pending).map((s) => s.budgetId));
  const unknown = new Set(
    counted?.spends
      .filter((s) => s.budgetId && s.budgetAmount === null && isInBudgetPeriod(s, counted.period))
      .map((s) => s.budgetId),
  );
  const spendingOf = (budget: Budget) =>
    counted && under && !unknown.has(budget.id)
      ? budgetSpending(budget, under, counted.period).unwrapOr(null)
      : null;

  const unpriced = new Set(summary.unconvertible.map((b) => b.name));
  const codes = new Set<string>();
  /** Undefined when there was something to add and none of it could be. */
  const sum = (amounts: readonly { money: Money; name: string }[]) => {
    let total: Money | undefined;
    for (const { money, name } of amounts) {
      const converted = table.convert(money, display);
      if (converted.isErr()) {
        unpriced.add(name);
        continue;
      }
      codes.add(money.currency.code);
      total = (total ?? Money.zero(currency.value)).add(converted.value)._unsafeUnwrap();
    }
    return amounts.length === 0 ? Money.zero(currency.value) : total;
  };

  const lines = [...summary.slices.map((s) => s.budget), ...summary.unconvertible].map(
    (budget) => ({ budget, spending: spendingOf(budget) }),
  );
  const known = counted !== null;
  const amounts = lines.flatMap(({ budget, spending }) =>
    spending ? [{ money: spending.left, name: budget.name }] : [],
  );
  const recorded = [...all.values()].flatMap((budget) => {
    const spending = spendingOf(budget);
    return spending && !spending.recorded.isZero()
      ? [{ money: spending.recorded, name: budget.name }]
      : [];
  });
  const loose = (counted?.spends ?? []).filter(
    (s) => s.budgetId === null && isInBudgetPeriod(s, counted!.period),
  );
  const priced = loose.flatMap((s) => {
    const own = registry.get(s.currency);
    if (own.isOk()) return [{ money: Money.of(s.amount, own.value), name: s.currency }];
    unpriced.add(s.currency);
    return [];
  });

  const recordedTotal = known && !unknown.size ? (sum(recorded) ?? null) : null;
  const looseTotal = !known || (loose.length > 0 && !priced.length) ? null : (sum(priced) ?? null);
  // A purchase made on the closing day after the close belongs to the new
  // total. Only move the date of the sum that actually includes it.
  const closingDay = period?.close?.takenOn;
  const onClose = counted?.spends.filter(
    (s) => s.spentOn === closingDay && isInBudgetPeriod(s, counted.period),
  );
  const recordedOnClose = onClose?.some(
    (s) => s.budgetId && codes.has(all.get(s.budgetId)?.monthlyLimit.currency.code ?? ''),
  );
  const looseOnClose = onClose?.some((s) => !s.budgetId && codes.has(s.currency));

  return {
    pending,
    period: period && {
      ...period,
      recordedFrom: closingDay && recordedOnClose ? closingDay : period.from,
      looseFrom: closingDay && looseOnClose ? closingDay : period.from,
    },
    days: period ? daysBetween(period.from, today) + 1 : 0,
    known,
    lines,
    later: summary.later,
    ended: summary.ended,
    left: known && !unknown.size && lines.length > 0 ? (sum(amounts) ?? null) : null,
    recorded: recordedTotal,
    loose: looseTotal,
    unpriced: [...unpriced],
    codes: [...codes],
  };
}
