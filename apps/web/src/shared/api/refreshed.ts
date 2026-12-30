import { shallowRef, type Ref } from 'vue';
import { hashKey, onlineManager, type QueryClient, type QueryKey } from '@tanstack/vue-query';
import { kindOf, tellsUnlisted } from './late-answers';
import { isReplayed } from './replayed';
import { afterWaiting, LET_GO_AFTER } from './write-time';

/**
 * Reads a list again after a write, and never from a request that went out before it.
 *
 * TanStack joins a read that is on its way while there is nothing in the cache yet, and
 * lets one go on that no screen looks at. Either may have been answered before the record
 * was there: the person would find an empty list and write it a second time. So such a
 * read is begun anew, and what the old one brings is thrown away.
 *
 * `everywhere`: the lists no screen shows now as well, not only when one is opened.
 */
export function readAgain(
  client: QueryClient,
  queryKey: QueryKey,
  everywhere = false,
): Promise<unknown> {
  const before = client.getQueryCache().findAll({ queryKey, fetchStatus: 'fetching' });
  for (const query of before)
    if (query.state.data === undefined) void query.cancel({ silent: true });
  const again = client.invalidateQueries({ queryKey, refetchType: everywhere ? 'all' : 'active' });
  /* `invalidateQueries` passes over the ones with nobody at them. */
  const left = before
    .filter((query) => !query.isActive() && (!everywhere || query.isDisabled()))
    .map((query) => query.fetch(undefined, { cancelRefetch: true }).catch(() => undefined));
  return everywhere ? Promise.all([again, ...left]) : again;
}

/** Waits for a read, but not for a connection: see `refreshed`. */
function whileOnline(read: Promise<unknown>): Promise<void> {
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
 * Reads again the lists a write changed and waits for them, but not for a connection.
 *
 * A read with no network pauses until there is one, and a mutation does not
 * settle before its `onSettled` does. So a write refused for want of a
 * connection kept its button turning, without a word, until the connection was
 * back, though it had failed at once (ADR 0012). Here the wait ends when the
 * connection does; the lists are read once it returns.
 */
export const refreshed = (client: QueryClient, ...keys: QueryKey[]): Promise<void> =>
  whileOnline(Promise.all(keys.map((key) => readAgain(client, key))));

/**
 * The same once a write has settled, and no longer than the person has to wait.
 *
 * The answer to a write is in its lists already (`answered.ts`), so what the next
 * screen shows is true, and reading them again only confirms it: that goes on behind
 * the form, which leaves on the answer. Waiting for it doubled the wait of every save
 * on a phone's connection (TASK-204). Three things are still waited for:
 *
 * - `unknown`, the lists the answer says nothing about: a screen opened before them
 *   would show what was there before;
 * - all of them after a refusal, which is about what the lists do not know yet;
 * - and after an answer that is not news (`replayed.ts`), which is in no list. Where the
 *   list cannot be read, it stays as it was: the record may have been changed or deleted
 *   since, and nobody here knows. The person is told that it is saved, or they would not
 *   find it and write another.
 *
 * `answered` begins with the list of the record itself.
 */
export async function reread(
  client: QueryClient,
  answer: unknown,
  failure: unknown,
  { answered, unknown = [] }: { answered: readonly QueryKey[]; unknown?: readonly QueryKey[] },
): Promise<void> {
  if (failure) return refreshed(client, ...answered, ...unknown);
  if (isReplayed(answer)) {
    const own = answered[0]!;
    const tell = tellsUnlisted(kindOf(`/${own.join('/')}`), answer);
    await readFirst(client, [...answered, ...unknown]);
    if (!isRead(client, own)) tell(untilRead(client, own));
    return;
  }
  void refreshed(client, ...answered);
  return unknown.length ? refreshed(client, ...unknown) : undefined;
}

/** The same where the lists are waited for after any answer: it says nothing of what they show. */
export const rereadAll = (
  client: QueryClient,
  answer: unknown,
  failure: unknown,
  ...keys: QueryKey[]
): Promise<void> =>
  isReplayed(answer)
    ? reread(client, answer, failure, { answered: keys })
    : refreshed(client, ...keys);

/** Whether anybody looks at them or not, and no longer than a write itself is waited for. */
function readFirst(client: QueryClient, keys: readonly QueryKey[]): Promise<void> {
  const read = Promise.all(keys.map((key) => readAgain(client, key, true)));
  return new Promise((resolve) => {
    const stop = afterWaiting(LET_GO_AFTER, resolve);
    void whileOnline(read).then(() => (stop(), resolve()));
  });
}

/** Whether the list has been read since the write. One that nobody has asked for yet will be. */
const isRead = (client: QueryClient, queryKey: QueryKey): boolean =>
  client
    .getQueryCache()
    .findAll({ queryKey, exact: true })
    .every(({ state }) => state.status === 'success' && !state.isInvalidated);

/**
 * True until the server has answered with the list, whoever asks for it. What a write puts
 * into it meanwhile (`manual`) is no such answer. A list that is thrown away is not waited for.
 */
function untilRead(client: QueryClient, queryKey: QueryKey): Readonly<Ref<boolean>> {
  const unread = shallowRef(true);
  const hash = hashKey(queryKey);
  const stop = client.getQueryCache().subscribe((event) => {
    if (event.query.queryHash !== hash) return;
    const read =
      event.type === 'updated' && event.action.type === 'success' && !event.action.manual;
    if (!read && event.type !== 'removed') return;
    stop();
    unread.value = false;
  });
  return unread;
}
