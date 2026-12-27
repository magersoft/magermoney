import { describe, expect, it } from 'vitest';
import { QueryClient } from '@tanstack/vue-query';
import { defaultQueryOptions, PERSIST_MAX_AGE, persistOptions, persister } from '../src/app/query';
import { NoAnswerError } from '../src/shared/api/client';

describe('query persistence', () => {
  it('busts the restored cache with the app version', () => {
    expect(persistOptions(new QueryClient()).buster).toBe(__APP_VERSION__);
  });

  it('persists through the given client and persister', () => {
    const client = new QueryClient();

    const options = persistOptions(client);

    expect(options.queryClient).toBe(client);
    expect(options.persister.persistClient).toBe(persister.persistClient);
    expect(options.persister.removeClient).not.toBe(persister.removeClient);
  });

  it('leaves the age limit to the persister: TanStack would drop the parked writes with the answers', () => {
    // `persisted-cache.test.ts` holds the persister to `PERSIST_MAX_AGE`.
    expect(persistOptions(new QueryClient()).maxAge).toBe(Number.POSITIVE_INFINITY);
    expect(PERSIST_MAX_AGE).toBe(7 * 24 * 3_600_000);
  });
});

it('asks once more after a lost read, but not after one that waited its time out', () => {
  const again = defaultQueryOptions.queries!.retry as (failures: number, error: Error) => boolean;
  expect(again(0, new TypeError('Failed to fetch'))).toBe(true);
  expect(again(1, new TypeError('Failed to fetch'))).toBe(false);
  expect(again(0, new NoAnswerError())).toBe(false);
});
