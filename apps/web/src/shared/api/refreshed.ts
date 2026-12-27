import { onlineManager, type QueryClient, type QueryKey } from '@tanstack/vue-query';

/**
 * Reads again the lists a write changed. The write's form waits for it, so the
 * screen it goes to has the answer already — but not for a connection.
 *
 * A read with no network pauses until there is one, and a mutation does not
 * settle before its `onSettled` does. So a write refused for want of a
 * connection kept its button turning, without a word, until the connection was
 * back, though it had failed at once (ADR 0012). Here the wait ends when the
 * connection does; the lists are read once it returns.
 */
export function refreshed(client: QueryClient, ...keys: QueryKey[]): Promise<void> {
  const read = Promise.all(keys.map((queryKey) => client.invalidateQueries({ queryKey })));
  return new Promise<void>((resolve) => {
    const finish = () => {
      stop();
      resolve();
    };
    const stop = onlineManager.subscribe((online) => {
      if (!online) finish();
    });
    void read.then(finish, finish);
    if (!onlineManager.isOnline()) finish();
  });
}
