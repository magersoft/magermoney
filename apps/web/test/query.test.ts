import { describe, expect, it } from 'vitest';
import { QueryClient } from '@tanstack/vue-query';
import { PERSIST_MAX_AGE, persistOptions, persister, queryClient } from '../src/app/query';
import { CURRENCIES_KEY } from '../src/modules/currencies/offline';
import { ApiError } from '../src/shared/api/client';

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

describe('a write refused for its currency', () => {
  const refuse = (code: string) =>
    queryClient
      .getMutationCache()
      .build(queryClient, { mutationFn: () => Promise.reject(new ApiError(400, code, 'no')) })
      .execute(undefined)
      .catch(() => {});
  const isStale = () => queryClient.getQueryState(CURRENCIES_KEY)?.isInvalidated;

  it('sends this device to read the list again: it still offers what has left it', async () => {
    queryClient.setQueryData(CURRENCIES_KEY, []);
    await refuse('negative_amount');
    expect(isStale()).toBe(false);
    await refuse('CURRENCY_NOT_CONNECTED');
    expect(isStale()).toBe(true);
    queryClient.clear();
  });
});
