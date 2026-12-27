/**
 * The accounts module's second public entry, for the composition root only:
 * the keys and the mutation registration a restored offline write needs,
 * without a single screen behind them. `index.ts` re-exports every page, so
 * importing the barrel from `app/` would drag all of them into the entry chunk
 * and undo the router's lazy loading.
 *
 * `JOURNAL_SCOPE` and `shiftBalances` are here too: the income and transfers
 * modules write to the same journal, their writes join the same queue, and
 * they patch the same balances while those writes are on their way. And
 * `formEdit`, by which the list of unsaved writes knows an edit of the form.
 */
export { ACCOUNTS_KEY, balancesKey } from './application/use-accounts';
export { formEdit } from './application/form-edit';
export { shiftBalances, type BalanceShift } from './application/optimistic-balances';
export {
  DELETE_BALANCE_KEY,
  EDIT_BALANCE_KEY,
  JOURNAL_SCOPE,
  registerAccountMutations,
  RECORD_BALANCE_KEY,
  UPDATE_ACCOUNT_KEY,
  type DeleteBalanceVars,
  type EditBalanceVars,
  type RecordBalanceVars,
  type UpdateAccountVars,
} from './application/mutation-defaults';
