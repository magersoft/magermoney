import { useNamedRecords } from '@/shared/query/use-named-records';
import { ACCOUNTS_KEY, useAccountsQuery } from './use-accounts';

/**
 * The accounts a form names by id (`useNamedRecords`). `kept` says that they
 * belong to a record already written: the server does not let such an account be
 * deleted, so it is never gone, only unknown.
 */
export const useNamedAccounts = (named: () => readonly string[], kept?: () => boolean) =>
  useNamedRecords({ key: ACCOUNTS_KEY, query: useAccountsQuery() }, named, kept);
