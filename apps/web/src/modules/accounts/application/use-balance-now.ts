import { onlineManager } from '@tanstack/vue-query';
import type { AccountDto } from '@magermoney/contracts';
import { useAccountsQuery } from './use-accounts';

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
  return (id) =>
    new Promise((resolve, reject) => {
      const stop = onlineManager.subscribe((online) => {
        if (online) return;
        stop();
        reject(new TypeError('The connection went while the balance was read'));
      });
      query
        .refetch({ throwOnError: true })
        .then(({ data }) => resolve(data?.find((a) => a.id === id)), reject)
        .finally(stop);
    });
}
