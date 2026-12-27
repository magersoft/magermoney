import { describe, expect, it } from 'vitest';
import { QueryClient } from '@tanstack/vue-query';
import { PERSIST_MAX_AGE, persistOptions, persister } from '../src/app/query';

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
