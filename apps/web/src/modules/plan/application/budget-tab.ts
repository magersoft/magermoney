import type { BudgetDto, SpendDto } from '@magermoney/contracts';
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
  spends: readonly SpendDto[] | null;
  /** Every Spend without a Budget, whatever its day is. */
  loose: readonly SpendDto[] | null;
  snapshots: readonly Snapshot[];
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
  period: BudgetPeriod;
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
  /** Without a Budget in the period; null when there is none in any. */
  loose: { recorded: Money | null; count: number } | null;
  /** What the rates cannot price: the names of Budgets, then the currencies of Spends. */
  unpriced: string[];
  /** The currencies the sums above were converted from. */
  codes: string[];
}

/** One Spend as its Budget knows it. An amount under a Budget that is gone from the list has no currency here. */
export function underBudget(
  { budgetId, budgetAmount, spentOn, createdAt }: SpendDto,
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
  const { spends, loose, table, registry, display, today } = input;
  const summary = summariseBudgets(input.budgets, table, registry, display, today);
  const currency = registry.get(display);
  if (!summary || !table || currency.isErr()) return undefined;

  const period = budgetPeriod(input.snapshots, today);
  const all = new Map(input.budgets.map((dto) => [dto.id, toBudget(dto, registry)]));
  const under = spends?.map((s) => underBudget(s, all.get(s.budgetId ?? '')));
  const spendingOf = (budget: Budget) =>
    under ? budgetSpending(budget, under, period).unwrapOr(null) : null;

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
  const known = under !== undefined;
  const amounts = lines.flatMap(({ budget, spending }) =>
    spending ? [{ money: spending.left, name: budget.name }] : [],
  );
  const recorded = [...all.values()].flatMap((budget) => {
    const spending = spendingOf(budget);
    return spending && !spending.recorded.isZero()
      ? [{ money: spending.recorded, name: budget.name }]
      : [];
  });
  const without = (loose ?? []).filter((s) => isInBudgetPeriod(s, period));
  const withoutBudget = without.flatMap((s) => {
    const own = registry.get(s.currency);
    if (own.isOk()) return [{ money: Money.of(s.amount, own.value), name: s.currency }];
    unpriced.add(s.currency);
    return [];
  });

  return {
    period,
    days: daysBetween(period.from, today) + 1,
    known,
    lines,
    later: summary.later,
    ended: summary.ended,
    left: known && lines.length > 0 ? (sum(amounts) ?? null) : null,
    recorded: known ? (sum(recorded) ?? null) : null,
    loose: loose?.length
      ? {
          recorded:
            without.length > 0 && withoutBudget.length === 0 ? null : (sum(withoutBudget) ?? null),
          count: without.length,
        }
      : null,
    unpriced: [...unpriced],
    codes: [...codes],
  };
}
