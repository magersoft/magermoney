import { describe, expect, it } from 'vitest';
import { QueryClient } from '@tanstack/vue-query';
import {
  defaultQueryOptions,
  PERSIST_MAX_AGE,
  persistOptions,
  persister,
  queryClient,
} from '../src/app/query';
import { CURRENCIES_KEY } from '../src/modules/currencies/offline';
import { INCOME_SOURCES_KEY } from '../src/modules/income/offline';
import { ApiError } from '../src/shared/api/client';
import { NoAnswerError } from '../src/shared/api/read-time';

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

describe('a write refused after the list changed', () => {
  const refuse = (code: string) =>
    queryClient
      .getMutationCache()
      .build(queryClient, { mutationFn: () => Promise.reject(new ApiError(400, code, 'no')) })
      .execute(undefined)
      .catch(() => {});

  it('refreshes only the sources when an account credit was refused as separate income', async () => {
    queryClient.setQueryData(INCOME_SOURCES_KEY, []);
    queryClient.setQueryData(CURRENCIES_KEY, []);
    try {
      await refuse('separate_income');
      expect(queryClient.getQueryState(INCOME_SOURCES_KEY)?.isInvalidated).toBe(true);
      expect(queryClient.getQueryState(CURRENCIES_KEY)?.isInvalidated).toBe(false);
    } finally {
      queryClient.clear();
    }
  });

  it.each([
    ['the list: it still offers what has left it', CURRENCIES_KEY],
    ['the sources: one may be in another currency by now', INCOME_SOURCES_KEY],
  ])('sends this device to read again %s', async (_, key) => {
    const isStale = () => queryClient.getQueryState(key)?.isInvalidated;
    queryClient.setQueryData(key, []);
    await refuse('negative_amount');
    expect(isStale()).toBe(false);
    await refuse('CURRENCY_NOT_CONNECTED');
    expect(isStale()).toBe(true);
    queryClient.clear();
  });
});

it('asks once more after a lost read, but not after one that was given up', () => {
  const again = defaultQueryOptions.queries!.retry as (failures: number, error: Error) => boolean;
  expect(again(0, new TypeError('Failed to fetch'))).toBe(true);
  expect(again(1, new TypeError('Failed to fetch'))).toBe(false);
  expect(again(0, new NoAnswerError())).toBe(false);
});
