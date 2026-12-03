import { afterEach, describe, expect, it } from 'vitest';
import { QueryClient, dehydrate, onlineManager } from '@tanstack/vue-query';
import { defaultQueryOptions } from '../src/app/query.js';
import { ApiError } from '../src/shared/api/client.js';

/**
 * A write nothing registered for the offline queue has its code only in the
 * screen that made it: restored from IndexedDB after a restart, it has nothing
 * to send it with, and it was lost without a word. Such a write is not kept
 * offline at all. Made with no connection it fails at once, so the form that
 * waits for it can say nothing was saved and keep what was typed.
 */

/** Mounted, as `VueQueryPlugin` mounts it. */
const clients: QueryClient[] = [];
const newClient = () => {
  const client = new QueryClient({ defaultOptions: defaultQueryOptions });
  client.mount();
  clients.push(client);
  return client;
};

afterEach(() => {
  onlineManager.setOnline(true);
  for (const client of clients.splice(0)) client.unmount();
});

/** How a promise stands after `ms`: settled one way or the other, or still waiting. */
function within(promise: Promise<unknown>, ms: number) {
  return Promise.race([
    promise.then(
      () => 'resolved' as const,
      () => 'rejected' as const,
    ),
    new Promise<'pending'>((resolve) => setTimeout(() => resolve('pending'), ms)),
  ]);
}

describe('a write with no offline registration', () => {
  it('fails at once with no connection: it is neither paused nor stored on the device', async () => {
    const client = newClient();
    onlineManager.setOnline(false);
    let attempts = 0;
    const mutation = client.getMutationCache().build(client, {
      mutationFn: async () => {
        attempts += 1;
        throw new TypeError('Failed to fetch');
      },
    });
    const settled = mutation.execute(undefined);

    // Longer than the retryer's first back-off, after which it would have paused.
    expect(await within(settled, 1500)).toBe('rejected');
    await expect(settled).rejects.toBeInstanceOf(TypeError);
    expect(attempts).toBe(1);
    expect(mutation.state.isPaused).toBe(false);
    expect(dehydrate(client).mutations).toEqual([]);
  }, 5000);

  it('still retries a lost answer while the connection is up', async () => {
    const client = newClient();
    let attempts = 0;
    const settled = client
      .getMutationCache()
      .build(client, {
        mutationFn: async () => {
          attempts += 1;
          if (attempts === 1) throw new TypeError('Failed to fetch');
          return 'saved';
        },
      })
      .execute(undefined);

    await expect(settled).resolves.toBe('saved');
    expect(attempts).toBe(2);
  }, 5000);

  it('stops retrying when the connection drops, instead of waiting for it', async () => {
    const client = newClient();
    let attempts = 0;
    const mutation = client.getMutationCache().build(client, {
      mutationFn: async () => {
        attempts += 1;
        // The first attempt is lost on the way, and the device goes offline meanwhile.
        onlineManager.setOnline(false);
        throw new TypeError('Failed to fetch');
      },
    });
    const settled = mutation.execute(undefined);

    expect(await within(settled, 1500)).toBe('rejected');
    expect(attempts).toBe(1);
    expect(dehydrate(client).mutations).toEqual([]);
  }, 5000);

  it('fails at once when the API turns it away for want of a session, instead of waiting for one', async () => {
    // Waiting is a pause, and a paused write is stored: restored after a
    // restart it has nothing to send it with. Queue writes wait (ADR 0011).
    const client = newClient();
    let attempts = 0;
    const mutation = client.getMutationCache().build(client, {
      mutationFn: async () => {
        attempts += 1;
        throw new ApiError(401, 'UNAUTHORIZED', 'Sign in required');
      },
    });
    const settled = mutation.execute(undefined);

    expect(await within(settled, 1500)).toBe('rejected');
    expect(attempts).toBe(1);
    expect(dehydrate(client).mutations).toEqual([]);
  }, 5000);

  it('never retries an answer the server gave', async () => {
    const client = newClient();
    let attempts = 0;
    const settled = client
      .getMutationCache()
      .build(client, {
        mutationFn: async () => {
          attempts += 1;
          throw new ApiError(409, 'category_name_taken', 'Taken');
        },
      })
      .execute(undefined);

    await expect(settled).rejects.toBeInstanceOf(ApiError);
    expect(attempts).toBe(1);
  });
});
