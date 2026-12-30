import {
  CurrencyRegistry,
  SAMPLE_CURRENCIES,
  SystemClock,
  type Clock,
  type Currency,
} from '@magermoney/domain';
import type { CurrencyDto } from '@magermoney/contracts';
import type { AppDeps } from '../../src/app.js';
import { MemoryProfileRepository } from '../../src/modules/profiles/infrastructure/memory-profile-repository.js';
import { MemoryRateRepository } from '../../src/modules/rates/infrastructure/memory-rate-repository.js';
import { MemoryUserCurrencyRepository } from '../../src/modules/currencies/infrastructure/memory-user-currency-repository.js';
import { memoryUnitOfWork } from '../../src/shared/db/unit-of-work.js';
import { MemoryEditLock } from '../../src/shared/edits/edit-lock.js';
import { MemoryIdempotencyRepository } from '../../src/shared/idempotency/memory-idempotency-repository.js';
import { MemoryAccountRepository } from '../../src/modules/accounts/infrastructure/memory-account-repository.js';
import { MemoryBalanceRepository } from '../../src/modules/accounts/infrastructure/memory-balance-repository.js';
import { MemoryTransferRepository } from '../../src/modules/transfers/infrastructure/memory-transfer-repository.js';
import { MemoryIncomeSourceRepository } from '../../src/modules/income-sources/infrastructure/memory-income-source-repository.js';
import { MemoryInflowRepository } from '../../src/modules/inflows/infrastructure/memory-inflow-repository.js';
import { MemoryExpenseCategoryRepository } from '../../src/modules/expenses/infrastructure/memory-expense-category-repository.js';
import { MemoryExpenseRepository } from '../../src/modules/expenses/infrastructure/memory-expense-repository.js';
import { MemorySpendRepository } from '../../src/modules/spends/infrastructure/memory-spend-repository.js';
import { MemoryBudgetRepository } from '../../src/modules/budgets/infrastructure/memory-budget-repository.js';
import { MemoryGoalRepository } from '../../src/modules/goals/infrastructure/memory-goal-repository.js';
import { MemoryAssetRepository } from '../../src/modules/assets/infrastructure/memory-asset-repository.js';
import { MemoryValuationRepository } from '../../src/modules/assets/infrastructure/memory-valuation-repository.js';
import { MemorySnapshotRepository } from '../../src/modules/snapshots/infrastructure/memory-snapshot-repository.js';

/** The sample set as the catalogue serves it, for the currency repositories. */
const toDto = (c: Currency): CurrencyDto => ({
  code: c.code,
  kind: c.kind,
  scale: c.scale,
  symbol: c.symbol ?? null,
  nameRu: null,
  nameEn: null,
  icon: null,
  rateSource: c.kind === 'crypto' ? 'coingecko' : 'open-er-api',
});

export function memoryRepos(
  profiles: MemoryProfileRepository = new MemoryProfileRepository([]),
  userCurrencies: MemoryUserCurrencyRepository = new MemoryUserCurrencyRepository(
    SAMPLE_CURRENCIES.map(toDto),
  ),
) {
  const balances = new MemoryBalanceRepository();
  const accounts = new MemoryAccountRepository(balances);
  const goals = new MemoryGoalRepository();
  accounts.priority = (id) => goals.rows.find((g) => g.id === id)?.sortOrder ?? 0;
  const transfers = new MemoryTransferRepository(accounts);
  const incomeSources = new MemoryIncomeSourceRepository();
  const inflows = new MemoryInflowRepository(incomeSources, accounts);
  balances.movement = (entry) => {
    const t = transfers.rows.find((t) => t.id === entry.transferId);
    if (t) return t.fromAccountId === entry.accountId ? '-' + t.amountSent : t.amountReceived;
    return inflows.rows.find((i) => i.id === entry.inflowId)?.creditedAmount ?? '0';
  };
  const spends = new MemorySpendRepository(balances);
  accounts.hasSpends = (user, account) => spends.has(user, account);
  const budgets = new MemoryBudgetRepository();
  budgets.totals = (user, id) => spends.budgetTotal(user, id);
  const expenses = new MemoryExpenseRepository();
  const expenseCategories = new MemoryExpenseCategoryRepository(expenses);
  const valuations = new MemoryValuationRepository();
  return {
    profiles,
    userCurrencies,
    accounts,
    balances,
    transfers,
    incomeSources,
    inflows,
    expenseCategories,
    expenses,
    budgets,
    spends,
    goals,
    assets: new MemoryAssetRepository(valuations),
    valuations,
    snapshots: new MemorySnapshotRepository(accounts),
    rates: new MemoryRateRepository(),
    idempotency: new MemoryIdempotencyRepository(),
    edits: new MemoryEditLock(),
  };
}

export function testDeps(over: Partial<AppDeps> = {}): AppDeps {
  // The unit of work must hand out the repositories the test actually inspects,
  // so it is built from the overridden ones when there are any.
  const profiles = (over.profiles as MemoryProfileRepository) ?? new MemoryProfileRepository([]);
  const userCurrencies =
    (over.userCurrencies as MemoryUserCurrencyRepository) ??
    new MemoryUserCurrencyRepository(SAMPLE_CURRENCIES.map(toDto));
  // One rate repository for the app and for its units of work, so a test that
  // seeds `rates` sees the same rows a close reads inside its transaction.
  const rates = over.rates ?? over.repos?.rates ?? new MemoryRateRepository();
  const repos = { ...(over.repos ?? memoryRepos(profiles, userCurrencies)), rates };
  return {
    clock: new SystemClock() as Clock,
    jwtSecret: 'test-secret-test-secret-test-secret-1234',
    cronSecret: 'cron',
    profiles,
    registry: CurrencyRegistry.sample(),
    userCurrencies,
    rateProviders: [],
    ...over,
    rates,
    repos,
    uow: over.uow ?? memoryUnitOfWork(repos),
  } as AppDeps;
}
