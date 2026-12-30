import type { AccountDto, BalanceEntryDto, BudgetDto } from '@magermoney/contracts';
import { Decimal } from '@magermoney/domain';
import { isReplayed } from '@/shared/api/replayed';

type Answer = Pick<BalanceEntryDto, 'accountId' | 'version' | 'fell'>;
type Account = Pick<AccountDto, 'id' | 'archivedAt' | 'isSpending'>;

/** Ask at the original answer only. A resumed write has no sheet to ask in. */
export function canAsk<T extends Answer>(
  answer: T | 'parked',
  accounts: readonly Account[],
): answer is T & { fell: string; version: string } {
  if (
    answer === 'parked' ||
    !answer.version ||
    !answer.fell ||
    isReplayed(answer) ||
    !new Decimal(answer.fell).gt(0)
  )
    return false;
  const active = accounts.filter((a) => a.archivedAt === null);
  const own = active.find((a) => a.id === answer.accountId);
  return !!own && (own.isSpending || !active.some((a) => a.isSpending));
}

export function activeBudgets<T extends Pick<BudgetDto, 'activeFrom' | 'activeTo'>>(
  budgets: readonly T[],
  day: string,
) {
  return budgets.filter((b) => b.activeFrom <= day && (!b.activeTo || day <= b.activeTo));
}
export interface Distribution {
  account: AccountDto;
  entry: BalanceEntryDto & { fell: string; version: string };
  day: string;
  budgets: BudgetDto[];
}

// Match the server's Addend throughout the supported PostgreSQL numeric range.
const Sum = Decimal.clone({ precision: 150_000 });

export function revisedFall(before: string, after: string) {
  const fall = new Sum(before).minus(after);
  return fall.gt(0) ? fall.toFixed() : null;
}

export function allocation(fell: string, values: Record<string, string>) {
  const rows = Object.entries(values).flatMap(([budgetId, amount]) =>
    amount && new Decimal(amount).gt(0) ? [{ budgetId, amount }] : [],
  );
  const total = rows.reduce((s, r) => s.plus(r.amount), new Sum(0));
  const left = new Sum(fell).minus(total);
  return { rows, total: total.toFixed(), left: left.abs().toFixed(), over: left.lt(0) };
}

export function toggleAmount(fell: string, values: Record<string, string>, id: string) {
  const { left, over } = allocation(fell, values);
  return values[id] || over || left === '0' ? '' : left;
}
