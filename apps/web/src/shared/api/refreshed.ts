import { onlineManager, type QueryClient, type QueryKey } from '@tanstack/vue-query';

/**
 * Reads again the lists a write changed and waits for them, but not for a connection.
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

/**
 * The same once a write has settled, and no longer than the person has to wait.
 *
 * The answer to a write is in its lists already (`answered.ts`), so what the next
 * screen shows is true, and reading them again only confirms it: that goes on behind
 * the form, which leaves on the answer. Waiting for it doubled the wait of every save
 * on a phone's connection (TASK-204). Two things are still waited for:
 *
 * - `unknown`, the lists the answer says nothing about: a screen opened before them
 *   would show what was there before;
 * - all of them after a refusal, which is about what the lists do not know yet.
 */
export function reread(
  client: QueryClient,
  failure: unknown,
  { answered, unknown = [] }: { answered: readonly QueryKey[]; unknown?: readonly QueryKey[] },
): Promise<void> {
  if (failure) return refreshed(client, ...answered, ...unknown);
  void refreshed(client, ...answered);
  return unknown.length ? refreshed(client, ...unknown) : Promise.resolve();
}
