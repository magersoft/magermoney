import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  QueryClient,
  dehydrate,
  hashKey,
  hydrate,
  onlineManager,
  type DehydratedState,
  type MutationKey,
} from '@tanstack/vue-query';
import { defaultQueryOptions } from '../src/app/query.js';
import { registerOfflineWrites } from '../src/app/offline-writes.js';
import type { ApiClient } from '../src/shared/api/client.js';
import samples from './fixtures/parked-writes.json';
import { typedBody } from './fixtures/typed-body.js';

/**
 * A write parked offline is stored in IndexedDB as the release that made it
 * left it, and sent by whichever release is running when the network comes
 * back (`shared/api/across-releases.ts`). `parked-writes.json` holds a sample of
 * every write as a release stored it, and this release must send each one as it
 * was meant. So a key, a queue or a variable can only change if the old shape
 * is still understood: the samples are only ever added to, never edited.
 */
type Sample = {
  parkedBy: string;
  sends: [
    method: string,
    path: string,
    body: unknown,
    idempotencyKey: string | null,
    /** Which version of the record it was made over: none before ADR 0031, and none is sent. */
    recordVersion?: string,
  ];
  mutation: DehydratedState['mutations'][number];
};
// Stored data, read back the way IndexedDB hands it over: untyped.
const writes = samples.writes as unknown as Sample[];
const queries = samples.queries as unknown as DehydratedState['queries'];

/** Whose writes the samples are. */
const OWNER = '99999999-9999-4999-8999-999999999999';

const offlineFetch: ApiClient = {
  fetch: async () => {
    throw new TypeError('Failed to fetch');
  },
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const bodyOf = (init?: RequestInit) =>
  typeof init?.body === 'string' ? typedBody(init.body) : null;

const clients: QueryClient[] = [];
/** Mounted, as `VueQueryPlugin` mounts it. */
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

describe('writes parked by an earlier release', () => {
  it('have a sample for every write this release registers, and no sampled key is gone', () => {
    const client = new QueryClient();
    const registered = vi.spyOn(client, 'setMutationDefaults');
    registerOfflineWrites(client, offlineFetch, () => OWNER);

    // Every registration passes a plain array; Vue Query only types it as possibly reactive.
    const keys = registered.mock.calls.map(([key]) => hashKey(key as MutationKey));
    const sampled = writes.map(({ mutation }) => hashKey(mutation.mutationKey ?? []));
    expect([...new Set(sampled)].sort()).toEqual([...new Set(keys)].sort());
  });

  it.each(writes)('keep $mutation.mutationKey in the queue it was parked in', ({ mutation }) => {
    // A restored write keeps the scope it was stored with; a new one takes
    // the registered one. If they differ, the two run side by side.
    const client = new QueryClient();
    registerOfflineWrites(client, offlineFetch, () => OWNER);

    expect(client.getMutationDefaults(mutation.mutationKey ?? []).scope).toEqual(mutation.scope);
  });

  it.each(writes)(
    'send $mutation.mutationKey parked by $parkedBy as it was meant',
    async ({ mutation, sends }) => {
      const fetch = vi.fn(async (_path: string, init?: RequestInit) =>
        init?.method === 'DELETE' ? new Response(null, { status: 204 }) : json({}),
      );
      const client = newClient();
      registerOfflineWrites(client, { fetch }, () => OWNER);
      hydrate(client, { queries, mutations: [mutation] });

      await client.resumePausedMutations();

      const sent = fetch.mock.calls
        .filter(([, init]) => init?.method !== 'GET')
        .map(([path, init]) => [
          init?.method,
          path,
          bodyOf(init),
          new Headers(init?.headers).get('idempotency-key'),
        ]);
      expect(sent).toEqual([sends.slice(0, 4)]);
      const [, init] = fetch.mock.calls.find(([, i]) => i?.method !== 'GET')!;
      expect(new Headers(init?.headers).get('record-version')).toBe(sends[4] ?? null);
    },
  );

  /*
   * A write with no registration fails at once with no connection (TASK-076):
   * only what is registered here is kept on the device. Each registration has
   * to say so itself, or its write would be refused offline like any other.
   */
  it.each(writes)(
    'park $mutation.mutationKey with no connection, rather than refuse it',
    async ({ mutation }) => {
      const client = new QueryClient({
        // The retryer pauses only after its back-off; none is needed to see it pause.
        defaultOptions: {
          ...defaultQueryOptions,
          mutations: { ...defaultQueryOptions.mutations, retryDelay: 0 },
        },
      });
      client.mount();
      clients.push(client);
      registerOfflineWrites(client, offlineFetch, () => OWNER);
      hydrate(client, { queries, mutations: [] });
      onlineManager.setOnline(false);

      const key = mutation.mutationKey ?? [];
      const write = client
        .getMutationCache()
        .build(client, { ...client.getMutationDefaults(key), mutationKey: key });
      void write.execute(mutation.state.variables).catch(() => undefined);
      await vi.waitFor(() => expect(write.state.isPaused).toBe(true));

      expect(write.state.status).toBe('pending');
      expect(dehydrate(client).mutations).toHaveLength(1);
    },
  );
});
