import { routeComponent, routeForm } from '@/shared/layout/route-fallback';

/** Public API of the accounts module: the list, the journal, and the capital summary built from them. */

export { toAccount } from './domain/mappers';
export { ACCOUNT_KIND_KEYS } from './domain/labels';
export { toCardItem, cardExpiry, accountReference } from './domain/account-card';
export { useAccounts, useAccount } from './application/use-accounts';
export { useNamedAccounts } from './application/use-named-accounts';
export { useAccountMoney } from './application/use-account-money';
export { useAccountCards } from './application/use-account-cards';
export {
  ACCOUNTS_KEY,
  registerAccountMutations,
  RECORD_BALANCE_KEY,
  UPDATE_ACCOUNT_KEY,
} from './offline';
export {
  useCreateAccount,
  useUpdateAccount,
  useArchiveAccount,
  useDeleteAccount,
} from './application/use-account-mutations';
export {
  useRecordBalance,
  useEditBalance,
  useDeleteBalance,
} from './application/use-record-balance';
export { useAccountBalances, useBalanceJournals } from './application/use-account-balances';
export { localDay } from './application/account-period';
export { oldestFirst } from './application/journal-order';
export { balanceAge, declaredAt, OLD_AFTER } from './application/balance-age';
export {
  useCapitalSummary,
  summarise,
  type CapitalSummary,
  type GroupSummary,
} from './application/use-capital-summary';
/**
 * The routed screens are async components: the app shell imports this barrel
 * statically (`QuickActions` needs `useAccounts` and the sheet), and a static
 * edge would drag every page into the entry chunk however lazily the router
 * asks for them.
 */
/** The list and an account: one component for both addresses, so the router keeps it between them. */
export const AccountsScreen = routeComponent(() => import('./ui/AccountsScreen.vue'));
export const AccountFormPage = routeForm(() => import('./ui/AccountFormPage.vue'));
export { default as RecordBalanceSheet } from './ui/RecordBalanceSheet.vue';
/** The line under the total about balances not updated for long, with the list and the round behind it. */
export { default as OldBalances } from './ui/OldBalances.vue';
