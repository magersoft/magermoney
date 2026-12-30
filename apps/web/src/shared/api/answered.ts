import type { QueryClient, QueryKey } from '@tanstack/vue-query';
import { isReplayed } from './replayed';

/**
 * What the server answered a write with, put into the list at once. The list is
 * read again all the same (`refreshed`): that is for the truth, this is for a
 * read that does not come through. Without it the next screen, and the form
 * opened from there, would show what was there before the save.
 *
 * A list that has not been read yet is left alone: a list of one would pass for
 * all of them. So is one of an answer that is not news (`replayed.ts`): `reread` waits
 * for the list then.
 *
 * `order` is the server's own, for a list that a screen shows as it comes: the
 * record stands in its place at once and does not move when the list is read.
 */
export function putInList<T extends { id: string }>(
  client: QueryClient,
  key: QueryKey,
  answer: T,
  order?: (a: T, b: T) => number,
): void {
  if (isReplayed(answer)) return;
  client.setQueryData<T[]>(key, (list) => {
    if (!list) return undefined;
    const next = list.some(({ id }) => id === answer.id)
      ? list.map((one) => (one.id === answer.id ? answer : one))
      : [...list, answer];
    return order ? next.sort(order) : next;
  });
}

/** The same for a record that was deleted. */
export function dropFromList(client: QueryClient, key: QueryKey, id: string): void {
  client.setQueryData<{ id: string }[]>(key, (list) => list?.filter((one) => one.id !== id));
}

/**
 * The same for one whose delete is a stamp: it leaves every list that shows it,
 * and its own screen has its name to show until the person is taken away.
 */
export function archiveInList(client: QueryClient, key: QueryKey, id: string): void {
  client.setQueryData<{ id: string; archivedAt: string | null }[]>(key, (list) =>
    list?.map((one) => (one.id === id ? { ...one, archivedAt: new Date().toISOString() } : one)),
  );
}
