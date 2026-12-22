import { ConflictError } from '../../../shared/errors/http.js';

export const monthNotClosable = () =>
  new ConflictError(
    'month_not_closable',
    'Only the month after the latest close can be closed, and only once it is over',
  );
export const monthAlreadyClosed = () =>
  new ConflictError('month_already_closed', 'This month is already closed');
export const noAccounts = () =>
  new ConflictError('no_accounts', 'There is no active account to close the month with');
export const snapshotNotRetakeable = () =>
  new ConflictError(
    'snapshot_not_retakeable',
    'Only the latest closed month can be retaken, and only in the month it was closed',
  );
