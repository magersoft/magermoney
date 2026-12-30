import type { UnsavedKind } from '../application/describe-unsaved';

/** What each kind of write is called in the list. */
export const KIND_KEYS: Record<UnsavedKind, string> = {
  'spend-create': 'quick.types.spend',
  'balance-record': 'unsaved.kind.balanceRecord',
  'balance-edit': 'unsaved.kind.balanceEdit',
  'balance-delete': 'unsaved.kind.balanceDelete',
  'account-update': 'unsaved.kind.accountUpdate',
  'transfer-create': 'unsaved.kind.transferCreate',
  'transfer-update': 'unsaved.kind.transferUpdate',
  'transfer-delete': 'unsaved.kind.transferDelete',
  payday: 'income.through',
  'inflow-create': 'unsaved.kind.inflowCreate',
  'inflow-update': 'unsaved.kind.inflowUpdate',
  'inflow-delete': 'unsaved.kind.inflowDelete',
  'profile-update': 'unsaved.kind.profileUpdate',
  unknown: 'unsaved.kind.unknown',
};

/** What is gone when what a write names is: a transfer names two accounts, an inflow a source. */
export const goneKey = (kind: UnsavedKind): string =>
  kind === 'transfer-create'
    ? 'unsaved.gone.accounts'
    : kind === 'inflow-create' || kind === 'payday'
      ? 'unsaved.gone.source'
      : 'unsaved.gone.account';
