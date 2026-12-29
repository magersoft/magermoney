import {
  Money,
  inflowValue,
  type Currency,
  type IncomeSource,
  type Inflow,
  type RateHistory,
} from '@magermoney/domain';

/** Actual receipts by calendar year. A missing rate invalidates only totals that need it. */
export function yearIncome(
  sources: readonly IncomeSource[],
  receipts: readonly Inflow[],
  history: RateHistory,
  display: Currency,
  hidden: boolean,
) {
  const separate = sources.filter((s) => s.separate);
  const bySource = new Map(separate.map((s) => [s.id, [] as Inflow[]]));
  const own: Inflow[] = [];
  for (const receipt of receipts) (bySource.get(receipt.incomeSourceId) ?? own).push(receipt);
  const sum = (rows: readonly Inflow[]) => {
    let total = Money.zero(display);
    if (hidden) return total;
    for (const row of rows) {
      const value = inflowValue(row, history, display);
      if (value.isErr()) return null;
      total = total.add(value.value)._unsafeUnwrap();
    }
    return total;
  };
  const mine = sum(own);
  let together = mine;
  const rows = separate.flatMap((s) => {
    const entries = bySource.get(s.id)!;
    if (!entries.length) return [];
    const amount = sum(entries);
    together = together && amount ? together.add(amount)._unsafeUnwrap() : null;
    return [{ id: s.id, name: s.name, amount }];
  });
  return { mine, rows, together };
}
