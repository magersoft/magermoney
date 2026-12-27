import type { QueryClient, QueryKey } from '@tanstack/vue-query';

/**
 * What the server answered a write with, put into the list at once. The list is
 * read again all the same (`refreshed`): that is for the truth, this is for a
 * read that does not come through. Without it the next screen, and the form
 * opened from there, would show what was there before the save.
 *
 * A list that has not been read yet is left alone: a list of one would pass for
 * all of them.
 */
export function putInList<T extends { id: string }>(
  client: QueryClient,
  key: QueryKey,
  answer: T,
): void {
  client.setQueryData<T[]>(key, (list) => {
    if (!list) return undefined;
    return list.some(({ id }) => id === answer.id)
      ? list.map((one) => (one.id === answer.id ? answer : one))
      : [...list, answer];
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
