/**
 * One place that turns an API error code into the message the person reads.
 * The API already answers with a human-readable `message`, but it is written in
 * English for the log, not for the screen, so each code the UI can actually
 * provoke gets its own i18n key. Anything else falls back to the generic
 * message of the screen that asked.
 */

import { amountsHidden } from '@magermoney/ui';
import { ApiError, isNetworkFailure, isUnanswered, NotSentError } from './client';
import { DeletionUnknownError } from './deletion';

/** Codes from `apps/api/src/shared/errors` and `packages/domain`, in the order the spec lists them. */
const KEY_BY_CODE: Record<string, string> = {
  record_changed: 'errors.recordChanged',
  record_gone: 'form.gone',
  balance_moved: 'errors.balanceMoved',
  balance_written_since: 'errors.balanceWrittenSince',
  asset_gone: 'assets.gone',
  recorded_in_future: 'errors.recordedInFuture',
  recorded_before_previous: 'errors.recordedBeforePrevious',
  entry_not_latest: 'errors.entryNotLatest',
  entry_not_manual: 'errors.entryNotManual',
  transfer_not_latest: 'errors.transferNotLatest',
  INSUFFICIENT_FUNDS: 'errors.insufficientFunds',
  account_already_linked: 'errors.accountAlreadyLinked',
  account_archived: 'errors.accountArchived',
  account_archived_meanwhile: 'errors.accountArchivedMeanwhile',
  account_has_history: 'errors.accountHasHistory',
  account_has_transfers: 'errors.accountHasTransfers',
  accounts_immutable: 'errors.accountsImmutable',
  amount_received_required: 'errors.amountReceivedRequired',
  TRANSFER_INVALID: 'errors.transferInvalid',
  received_in_future: 'errors.receivedInFuture',
  credit_not_latest: 'errors.creditNotLatest',
  inflow_not_latest: 'errors.inflowNotLatest',
  credited_amount_required: 'errors.creditedAmountRequired',
  credited_mismatch: 'errors.creditedMismatch',
  non_positive_amount: 'errors.nonPositiveAmount',
  credited_without_account: 'errors.creditedWithoutAccount',
  active_period_invalid: 'errors.activePeriodInvalid',
  payday_undo_conflict: 'errors.paydayUndoConflict',
  payday_changed: 'errors.paydayChanged',
  pay_days_invalid: 'errors.payDaysInvalid',
  rate_out_of_range: 'errors.rateOutOfRange',
  separate_income: 'errors.separateIncome',
  source_has_credits: 'errors.sourceHasCredits',
  source_has_inflows: 'errors.sourceHasInflows',
  default_account_not_found: 'errors.defaultAccountNotFound',
  account_has_inflows: 'errors.accountHasInflows',
  account_has_spends: 'errors.accountHasSpends',
  balance_has_spends: 'errors.balanceHasSpends',
  budget_has_spends: 'errors.budgetHasSpends',
  spends_read_only: 'errors.spendsReadOnly',
  account_in_snapshot: 'errors.accountInSnapshot',
  billing_month_requires_yearly: 'errors.billingMonthRequiresYearly',
  category_name_taken: 'errors.categoryNameTaken',
  category_has_expenses: 'errors.categoryHasExpenses',
  idempotency_key_reused: 'errors.idempotencyKeyReused',
  range_too_long: 'errors.rangeTooLong',
  month_not_closable: 'errors.monthNotClosable',
  month_already_closed: 'errors.monthAlreadyClosed',
  no_accounts: 'errors.noAccounts',
  full_card_number: 'errors.fullCardNumber',
  CURRENCY_IN_USE: 'errors.currencyInUse',
  CURRENCY_NOT_CONNECTED: 'errors.currencyNotConnected',
  LAST_CURRENCY: 'errors.lastCurrency',
  snapshot_not_retakeable: 'errors.snapshotNotRetakeable',
  valuation_exists: 'assets.valuationOneADay',
};

/** Refusals that say how one amount compares with another. */
const ABOUT_AMOUNTS = new Set([
  'INSUFFICIENT_FUNDS',
  'TRANSFER_INVALID',
  'credited_mismatch',
  'non_positive_amount',
]);

/**
 * The i18n key for a failure, or `fallbackKey` when it is not one the UI has
 * words for. A request that never left the device saved nothing, and says so:
 * a write with no place in the offline queue fails that way at once with no
 * connection, while its form is still open on what was typed. One that went out
 * and got no answer may have been saved, and says that instead: a repeat is safe,
 * a create goes out under the key it had (`intentKey`).
 *
 * The answer changes when amounts are hidden, so keep the failure and ask where
 * the words are shown: `toast(() => t(errorKeyFor(e, …)))`, or a `computed`.
 */
export function errorKeyFor(e: unknown, fallbackKey: string): string {
  if (e instanceof NotSentError) return 'offline.notSaved';
  if (isUnanswered(e)) return 'offline.unanswered';
  if (!(e instanceof ApiError)) return fallbackKey;
  return errorKeyForCode(e.code, fallbackKey);
}

/**
 * The same for a delete. What was not deleted is not «not saved»: the person
 * asks whether the record is still there. That it is, is said only when the
 * request never left the device or the server refused it (`useDeletion`).
 */
export function deleteErrorKeyFor(e: unknown, fallbackKey: string): string {
  if (e instanceof DeletionUnknownError) return 'offline.deleteUnknown';
  if (e instanceof ApiError && e.code === 'record_changed') return 'errors.deleteChanged';
  return isNetworkFailure(e) ? 'offline.notDeleted' : errorKeyFor(e, fallbackKey);
}

/** The same for a delete of the queue. With no connection it waits, so one that failed without an answer had left. */
export const queuedDeleteErrorKeyFor = (e: unknown): string =>
  isUnanswered(e) ? 'offline.deleteUnknown' : deleteErrorKeyFor(e, 'offline.deleteFailed');

/**
 * The same, for a failure kept by its code alone (a write refused while nobody
 * was watching). While amounts are hidden a refusal over them names no reason.
 */
export function errorKeyForCode(code: string, fallbackKey: string): string {
  if (amountsHidden() && ABOUT_AMOUNTS.has(code)) return 'errors.amountsHidden';
  return KEY_BY_CODE[code] ?? fallbackKey;
}

/**
 * How long the words of a failure stay. That nobody knows whether the record is gone may be the last
 * thing said of it, with no connection for hours: it stays as long as an outcome does
 * (`write-words.ts`).
 */
export const staysFor = (key: string): { duration?: number } =>
  key === 'offline.deleteUnknown' ? { duration: 10_000 } : {};
