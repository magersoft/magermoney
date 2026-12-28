import { hashKey, onlineManager, useQueryClient } from '@tanstack/vue-query';
import type { AccountDto } from '@magermoney/contracts';
import { onScopeDispose } from 'vue';
import { ACCOUNTS_KEY, useAccountsQuery } from './use-accounts';

/** Follows the lists the server gives; one that a write patched here is no word of it. */
function useServerAnswers() {
  const cache = useQueryClient().getQueryCache();
  const accounts = hashKey(ACCOUNTS_KEY);
  return (hear: (list: AccountDto[]) => void) =>
    cache.subscribe((event) => {
      if (event.type !== 'updated' || event.query.queryHash !== accounts) return;
      const { action } = event;
      if (action.type === 'success' && !action.manual) hear(action.data as AccountDto[]);
    });
}

/** Runs each time the server has said anew what accounts there are. */
export function useAccountsAnswer(run: () => void): void {
  onScopeDispose(useServerAnswers()(run));
}

/**
 * The account as the server has it at this moment, for a write that leans on
 * what is there and not on what the person typed. The saved list counts as fresh
 * for a minute and may be older still while its answer is on the way, so it is
 * asked for anew and not joined: an answer already on its way may have been made
 * before another device wrote.
 *
 * Nothing when the account is no longer there. Rejects when the server did not
 * say: refused, silent for as long as any read may be (`read-time.ts`), or the
 * connection went meanwhile. A read without one waits for it to come back, and
 * the person must not wait along.
 */
export function useBalanceNow(): (id: string) => Promise<AccountDto | undefined> {
  const query = useAccountsQuery();
  const answers = useServerAnswers();
  return (id) =>
    new Promise((resolve, reject) => {
      /*
       * What the server said, and not what the read ends with: a write that
       * patches the list cancels the read, and a cancelled one ends well, with
       * the list from before it.
       */
      let said: AccountDto[] | undefined;
      const heard = answers((list) => (said = list));
      const went = onlineManager.subscribe((online) => {
        if (!online) reject(new TypeError('The connection went while the balance was read'));
      });
      query
        .refetch({ throwOnError: true })
        .then(() => {
          if (said) resolve(said.find((a) => a.id === id));
          else reject(new Error('The balance was not read: a write took its place'));
        }, reject)
        .finally(() => {
          heard();
          went();
        });
    });
}
