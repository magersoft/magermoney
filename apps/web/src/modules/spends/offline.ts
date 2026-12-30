/**
 * The spends module's second public entry, with no screen behind it: the keys, and
 * what a Spend that waits for a connection keeps in its variables.
 */
export { SPENDS_KEY } from './application/spend-lists';
export { CREATE_SPEND_KEY, type CreateSpendVars } from './application/waiting-spends';
export { registerSpendMutations } from './application/register-spend';
