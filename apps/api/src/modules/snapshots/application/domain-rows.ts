import { Result } from 'neverthrow';
import {
  Decimal,
  Money,
  type Account,
  type Budget,
  type CurrencyLookup,
  type Expense,
  type Rate,
  type UnknownCurrencyError,
} from '@magermoney/domain';
import type { AccountRow } from '../../accounts/application/account-repository.js';
import type { BudgetRow } from '../../budgets/application/budget-repository.js';
import type { ExpenseRow } from '../../expenses/application/expense-repository.js';
import type { RateRow } from '../../rates/application/rate-repository.js';

/** Stored rows as the domain reads them: amounts become Money in their own currency. */

export const toAccount = (
  registry: CurrencyLookup,
  r: AccountRow,
): Result<Account, UnknownCurrencyError> =>
  registry.get(r.currency).map((currency) => ({
    id: r.id,
    name: r.name,
    bank: r.bank,
    country: r.country,
    kind: r.kind,
    cardType: r.cardType,
    isSpending: r.isSpending,
    isPinned: r.isPinned,
    sortOrder: r.sortOrder,
    archived: r.archivedAt !== null,
    // No Balance entry yet: the Account holds nothing.
    balance: r.balance === null ? Money.zero(currency) : Money.of(r.balance, currency),
  }));

export const toExpense = (
  registry: CurrencyLookup,
  r: ExpenseRow,
): Result<Expense, UnknownCurrencyError> =>
  registry.get(r.currency).map((currency) => ({
    id: r.id,
    categoryId: r.categoryId,
    name: r.name,
    amount: Money.of(r.amount, currency),
    period: r.period,
    billingDay: r.billingDay,
    billingMonth: r.billingMonth,
    isEssential: r.isEssential,
    activeFrom: r.activeFrom,
    activeTo: r.activeTo,
  }));

export const toBudget = (
  registry: CurrencyLookup,
  r: BudgetRow,
): Result<Budget, UnknownCurrencyError> =>
  registry.get(r.currency).map((currency) => ({
    id: r.id,
    name: r.name,
    icon: r.icon,
    monthlyLimit: Money.of(r.monthlyLimit, currency),
    activeFrom: r.activeFrom,
    activeTo: r.activeTo,
  }));

export const toRate = (r: RateRow): Rate => ({
  base: r.base,
  quote: 'USD',
  value: new Decimal(r.value),
  date: r.date,
  source: r.source,
});

/** Maps every row, or fails on the first currency the registry does not know. */
export const all = <R, T>(rows: readonly R[], map: (r: R) => Result<T, UnknownCurrencyError>) =>
  Result.combine(rows.map(map));
