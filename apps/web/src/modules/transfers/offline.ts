/**
 * The transfers module's second public entry, for the composition root only:
 * the keys and the mutation registration a restored offline write needs, with
 * no screen behind them (see `modules/accounts/offline.ts`).
 */
export { TRANSFERS_KEY } from './application/use-transfers';
export {
  CREATE_TRANSFER_KEY,
  DELETE_TRANSFER_KEY,
  registerTransferMutations,
  UPDATE_TRANSFER_KEY,
  type CreateTransferVars,
  type DeleteTransferVars,
  type UpdateTransferVars,
} from './application/mutation-defaults';
