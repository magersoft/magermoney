import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import {
  QueryClient,
  VueQueryPlugin,
  dehydrate,
  hydrate,
  onlineManager,
  useMutation,
  type DehydratedState,
} from '@tanstack/vue-query';
import { defaultQueryOptions } from '../src/app/query.js';
import {
  pendingUnlessParked,
  settledOrParked,
  type WriteOutcome,
} from '../src/shared/api/offline-write.js';
import {
  pendingId,
  rememberSentId,
  sentIdOf,
  UnsentRowError,
} from '../src/shared/api/pending-ids.js';
import { SilentWriteError } from '../src/shared/api/write-time.js';
import { invalidateWhenDrained } from '../src/shared/api/write-queue.js';

const KEY = '0f8d3c1e-5b7a-4c2d-9e6f-1a2b3c4d5e6f';
const SENT = '22222222-2222-4222-8222-222222222222';

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((res) => (resolve = res));
  return { promise, resolve };
}

afterEach(() => {
  onlineManager.setOnline(true);
});

describe('a row that has not reached the server yet', () => {
  it('is sent under the id the server gave it once its create has answered', () => {
    const qc = new QueryClient();
    rememberSentId(qc, pendingId(KEY), SENT);

    expect(sentIdOf(qc, pendingId(KEY))).toBe(SENT);
  });

  it('keeps that link across a closed tab, with the rest of the persisted cache', () => {
    const before = new QueryClient();
    rememberSentId(before, pendingId(KEY), SENT);
    const persisted = JSON.parse(JSON.stringify(dehydrate(before))) as DehydratedState;

    const after = new QueryClient();
    hydrate(after, persisted);

    expect(sentIdOf(after, pendingId(KEY))).toBe(SENT);
  });

  it('refuses to be sent while nothing on the server answers for it', () => {
    const qc = new QueryClient();

    expect(() => sentIdOf(qc, pendingId(KEY))).toThrow(UnsentRowError);
  });

  it('leaves an id the server made alone', () => {
    const qc = new QueryClient();
    rememberSentId(qc, pendingId(KEY), SENT);

    expect(sentIdOf(qc, SENT)).toBe(SENT);
  });
});

describe('writes that share a queue', () => {
  it('refetch nothing while another write in the queue is still on its way, then everything any of them touched', async () => {
    const qc = new QueryClient({ defaultOptions: defaultQueryOptions });
    qc.mount();
    const invalidate = vi.spyOn(qc, 'invalidateQueries');
    const first = deferred<void>();
    const second = deferred<void>();
    const build = (gate: Promise<void>, key: string) =>
      qc
        .getMutationCache()
        .build(qc, {
          scope: { id: 'q' },
          mutationFn: () => gate,
          onSettled: () => invalidateWhenDrained(qc, 'q', [[key]]),
        })
        .execute(undefined);

    const a = build(first.promise, 'a');
    const b = build(second.promise, 'b');
    first.resolve();
    await a;
    // The second write is still queued: a refetch now would paint over its optimistic patch.
    expect(invalidate).not.toHaveBeenCalled();

    second.resolve();
    await b;
    expect(
      invalidate.mock.calls.map(([f]) => (f as { queryKey?: unknown } | undefined)?.queryKey),
    ).toEqual([['a'], ['b']]);
    qc.unmount();
  });
});

describe('a write waiting in its queue', () => {
  function mountTwo(qc: QueryClient, gate: Promise<void>) {
    let first!: ReturnType<typeof useMutation<void, Error, void>>;
    let second!: ReturnType<typeof useMutation<void, Error, void>>;
    let busy!: ReturnType<typeof pendingUnlessParked>;
    const Probe = defineComponent({
      setup() {
        first = useMutation<void, Error, void>({ scope: { id: 'q' }, mutationFn: () => gate });
        second = useMutation<void, Error, void>({
          scope: { id: 'q' },
          mutationFn: async () => undefined,
        });
        busy = pendingUnlessParked(second);
        return () => h('div');
      },
    });
    mount(Probe, { global: { plugins: [[VueQueryPlugin, { queryClient: qc }]] } });
    return { first: () => first, second: () => second, busy: () => busy };
  }

  it('keeps its form busy while it waits online, and lets it go once it is parked', async () => {
    const qc = new QueryClient({ defaultOptions: defaultQueryOptions });
    const gate = deferred<void>();
    const { first, second, busy } = mountTwo(qc, gate.promise);

    void first().mutateAsync();
    void second().mutateAsync();
    await flushPromises();
    // Waiting for the one ahead is still waiting: a second tap now would send it twice.
    expect(busy().value).toBe(true);

    onlineManager.setOnline(false);
    await flushPromises();
    expect(busy().value).toBe(false);
  });

  it('is not parked while the connection is up: it goes out as soon as the one ahead answers', async () => {
    const qc = new QueryClient({ defaultOptions: defaultQueryOptions });
    const gate = deferred<void>();
    const { first, second } = mountTwo(qc, gate.promise);

    void first().mutateAsync();
    let outcome: WriteOutcome | undefined;
    void settledOrParked(second().mutateAsync(), second()).then((o) => (outcome = o));
    await flushPromises();
    expect(second().isPaused.value).toBe(true);
    expect(outcome).toBeUndefined();

    gate.resolve();
    await flushPromises();
    expect(outcome).toBe('sent');
  });

  it('is parked once the server was silent about it, whatever the connection says', async () => {
    const qc = new QueryClient({ defaultOptions: defaultQueryOptions });
    let write!: ReturnType<typeof useMutation<void, Error, void>>;
    let busy!: ReturnType<typeof pendingUnlessParked>;
    const Probe = defineComponent({
      setup() {
        write = useMutation<void, Error, void>({
          retry: 3,
          mutationFn: () => Promise.reject(new SilentWriteError()),
        });
        busy = pendingUnlessParked(write);
        return () => h('div');
      },
    });
    mount(Probe, { global: { plugins: [[VueQueryPlugin, { queryClient: qc }]] } });
    const outcome = settledOrParked(write.mutateAsync(), write);
    expect(await outcome).toBe('parked');
    expect(write.isPending.value).toBe(true);
    expect(busy.value).toBe(false);
  });

  it('is parked when there is no connection to send it on', async () => {
    const qc = new QueryClient({ defaultOptions: defaultQueryOptions });
    const gate = deferred<void>();
    const { first, second } = mountTwo(qc, gate.promise);
    onlineManager.setOnline(false);

    void first().mutateAsync();
    let outcome: WriteOutcome | undefined;
    void settledOrParked(second().mutateAsync(), second()).then((o) => (outcome = o));
    await flushPromises();

    expect(outcome).toBe('parked');
  });

  it('is parked when the connection drops while it waits', async () => {
    const qc = new QueryClient({ defaultOptions: defaultQueryOptions });
    const gate = deferred<void>();
    const { first, second } = mountTwo(qc, gate.promise);

    void first().mutateAsync();
    let outcome: WriteOutcome | undefined;
    void settledOrParked(second().mutateAsync(), second()).then((o) => (outcome = o));
    await flushPromises();
    expect(outcome).toBeUndefined();

    onlineManager.setOnline(false);
    await flushPromises();
    expect(outcome).toBe('parked');
  });
});
