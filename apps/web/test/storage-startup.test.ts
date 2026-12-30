import { persistQueryClientRestore } from '@tanstack/query-persist-client-core';
import { dehydrate, QueryClient } from '@tanstack/vue-query';
import { afterEach, expect, it, vi } from 'vitest';
import { createPersister, persistOptions } from '../src/app/query';
import { ThisTab } from '../src/shared/api/tabs';
import { UNSAVED_KEY, unsavedWrites } from '../src/shared/api/unsaved-writes';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function snapshot(holder?: string) {
  const source = new QueryClient();
  source.setQueryData(UNSAVED_KEY, [{ id: 'refusal' }]);
  source.getMutationCache().build(source, { mutationKey: ['parked'] });
  const state = dehydrate(source, { shouldDehydrateMutation: () => true });
  state.mutations[0]!.state = { ...state.mutations[0]!.state, status: 'pending', isPaused: true };
  if (holder) Object.assign(state.mutations[0]!, { holder });
  source.clear();
  return JSON.stringify({ timestamp: Date.now(), buster: __APP_VERSION__, clientState: state });
}

it.each([false, true])(
  'bounds financial storage startup (retry also stalls: %s)',
  async (stuck) => {
    vi.useFakeTimers();
    const raw = snapshot();
    const first = { onsuccess: () => {}, result: { transaction: vi.fn(), close: vi.fn() } };
    const read = { onsuccess: () => {}, result: raw };
    const retry = {
      onsuccess: () => {},
      result: { transaction: () => ({ objectStore: () => ({ get: () => read }) }), close: vi.fn() },
    };
    const open = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(retry).mockReturnValue({});
    vi.stubGlobal('indexedDB', { open });
    const client = new QueryClient();
    const device = createPersister();
    const options = persistOptions(client, device);
    const remove = vi.spyOn(options.persister, 'removeClient');
    const ready = vi.fn();
    const restored = persistQueryClientRestore(options).then(ready);
    await vi.advanceTimersByTimeAsync(2499);
    expect(open).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(open).toHaveBeenCalledTimes(2);
    if (!stuck) {
      retry.onsuccess();
      await vi.advanceTimersByTimeAsync(0);
      read.onsuccess();
    }
    await vi.advanceTimersByTimeAsync(5000);
    expect(open).toHaveBeenCalledTimes(stuck ? 3 : 2);
    expect(ready).toHaveBeenCalledOnce();
    await restored;
    expect(remove).not.toHaveBeenCalled();
    expect(device.shared.lastSaveSucceeded()).toBe(!stuck);
    first.onsuccess();
    await vi.advanceTimersByTimeAsync(0);
    expect(first.result.close).toHaveBeenCalledOnce();
    expect(first.result.transaction).not.toHaveBeenCalled();
    expect(client.getMutationCache().getAll()).toHaveLength(stuck ? 0 : 1);
    expect(unsavedWrites(client).map((w) => w.id)).toEqual(stuck ? [] : ['refusal']);
    client.clear();
  },
);

it('stops startup before a session can claim unread data', async () => {
  vi.stubGlobal('indexedDB', {
    open: () => {
      throw new DOMException('Denied', 'SecurityError');
    },
  });
  const { cacheRestored, clientPersister } = await import('../src/app/query');
  const client = new QueryClient();
  const claim = vi.fn();
  const gate = cacheRestored.then(claim);
  const [stop, ready] = clientPersister(client);
  try {
    await expect(gate).rejects.toMatchObject({
      message: 'Device cache unavailable',
      cause: { name: 'SecurityError' },
    });
    await ready;
    expect(claim).not.toHaveBeenCalled();
  } finally {
    stop();
    client.clear();
  }
});

it.each([false, true])(
  'times out a claim only while it can abort (committing: %s)',
  async (committing) => {
    vi.useFakeTimers();
    const abort = vi.fn(() => {
      if (committing) throw new DOMException('Committing', 'InvalidStateError');
    });
    const read = { result: 'before', onsuccess: () => {} };
    const transaction = { abort, oncomplete: () => {}, objectStore: () => store };
    const store = { get: () => read, put: vi.fn(), transaction };
    const request = {
      onsuccess: () => {},
      result: { transaction: () => transaction, close: vi.fn() },
    };
    vi.stubGlobal('indexedDB', { open: () => request });
    const { update } = await import('idb-keyval');
    const { financialStorage } = await import('../src/shared/api/financial-storage');
    const outcome = vi.fn();
    const claim = update('queue', () => 'after', financialStorage).then(
      () => outcome('committed'),
      () => outcome('failed'),
    );
    request.onsuccess();
    await vi.advanceTimersByTimeAsync(0);
    read.onsuccess();
    expect(store.put).toHaveBeenCalledWith('after', 'queue');
    await vi.advanceTimersByTimeAsync(3000);
    expect(abort).toHaveBeenCalledOnce();
    if (committing) {
      // A pause while waiting for the real outcome can delay the final timer too.
      vi.setSystemTime(Date.now() + 6100);
      await vi.advanceTimersByTimeAsync(2000);
      expect(outcome).not.toHaveBeenCalled();
      transaction.oncomplete();
    }
    await claim;
    expect(outcome).toHaveBeenCalledWith(committing ? 'committed' : 'failed');
  },
);

function startingTab(query: () => Promise<LockManagerSnapshot>) {
  return new ThisTab(
    { request: () => new Promise(() => {}), query },
    { isShown: () => true, subscribe: () => () => {} },
    { post: () => {}, listen: () => () => {} },
  );
}

it('restores a card and claims a write when each step takes 1750 ms', async () => {
  vi.useFakeTimers();
  const raw = snapshot();
  const delay = (step: () => void) => setTimeout(step, 1750);
  const tab = startingTab(() => new Promise((resolve) => delay(() => resolve({ held: [] }))));
  const abort = vi.fn();
  const put = vi.fn(() => delay(() => transaction.oncomplete()));
  const get = () => {
    const read = { result: raw, onsuccess: () => {} };
    delay(() => read.onsuccess());
    return read;
  };
  const transaction = { abort, oncomplete: () => {}, objectStore: () => store };
  const store = { get, put, transaction };
  const open = vi.fn(() => {
    const request = {
      result: { transaction: () => transaction, close: vi.fn() },
      onsuccess: () => {},
    };
    delay(() => request.onsuccess());
    return request;
  });
  vi.stubGlobal('indexedDB', { open });
  const client = new QueryClient();
  const device = createPersister(tab);
  const ready = persistQueryClientRestore(persistOptions(client, device));
  await vi.advanceTimersByTimeAsync(6 * 1750);
  await ready;
  expect(open).toHaveBeenCalledTimes(2);
  expect(put).toHaveBeenCalledOnce();
  expect(abort).not.toHaveBeenCalled();
  expect(client.getMutationCache().getAll()).toHaveLength(1);
  expect(unsavedWrites(client)).toHaveLength(1);
  tab.close();
  client.clear();
});

it.each([
  { late: 0, stuck: false },
  { late: 200, stuck: false },
  { late: 350, stuck: false },
  { late: 6100, stuck: true },
])(
  'allows one short window for events after the timer fires $late ms late (stalled: $stuck)',
  async ({ late, stuck }) => {
    vi.useFakeTimers();
    const lookup = Promise.withResolvers<LockManagerSnapshot>();
    const tab = startingTab(() => lookup.promise);
    const client = new QueryClient();
    const device = createPersister(tab);
    const read = { onsuccess: () => {}, result: undefined };
    const open = {
      onsuccess: () => {},
      result: {
        transaction: () => ({ objectStore: () => ({ get: () => read }) }),
        close: vi.fn(),
      },
    };
    vi.stubGlobal('indexedDB', { open: () => open });
    const ready = vi.fn();
    void persistQueryClientRestore(persistOptions(client, device)).then(ready);
    vi.setSystemTime(Date.now() + late);
    await vi.advanceTimersByTimeAsync(5000);
    await vi.advanceTimersByTimeAsync(499);
    expect(ready).not.toHaveBeenCalled();
    if (!stuck) {
      lookup.resolve({ held: [] });
      await vi.advanceTimersByTimeAsync(0);
      open.onsuccess();
      await vi.advanceTimersByTimeAsync(0);
      read.onsuccess();
    }
    // Even a second late firing cannot extend the same wait again.
    vi.setSystemTime(Date.now() + 6100);
    await vi.advanceTimersByTimeAsync(1);
    expect(ready).toHaveBeenCalledOnce();
    expect(device.shared.lastSaveSucceeded()).toBe(!stuck);
    tab.close();
    client.clear();
  },
);

it.each(['storage', 'queue'])('distinguishes a silent %s at startup', async (step) => {
  vi.useFakeTimers();
  const open = vi.fn(() => ({}));
  vi.stubGlobal('indexedDB', { open });
  const tab = step === 'queue' ? startingTab(() => new Promise(() => {})) : undefined;
  const device = createPersister(tab);
  const failure = expect(device.restoreClient()).rejects.toMatchObject({
    name: step === 'queue' ? 'QueueTimeoutError' : 'StorageTimeoutError',
  });
  await vi.advanceTimersByTimeAsync(tab ? 5500 : 7500);
  await failure;
  expect(open).toHaveBeenCalledTimes(tab ? 0 : 3);
  tab?.close();
});

it('the final read restores the card without returning a write held by another open tab', async () => {
  vi.useFakeTimers();
  const tab = startingTab(async () => ({ held: [{ name: 'magermoney:tab:peer' }] }));
  const read = { onsuccess: () => {}, result: snapshot('peer') };
  const transaction = vi.fn(() => ({ objectStore: () => ({ get: () => read }) }));
  const last = { onsuccess: () => {}, result: { transaction, close: vi.fn() } };
  const open = vi.fn().mockReturnValueOnce({}).mockReturnValueOnce({}).mockReturnValueOnce(last);
  vi.stubGlobal('indexedDB', { open });
  try {
    expect((await tab.around()).open.has('peer')).toBe(true);
    const restoring = createPersister(tab).restoreClient();
    await vi.advanceTimersByTimeAsync(5000);
    expect(open).toHaveBeenCalledTimes(3);
    last.onsuccess();
    await vi.advanceTimersByTimeAsync(0);
    read.onsuccess();
    const restored = await restoring;
    expect(transaction).toHaveBeenCalledWith('keyval', 'readonly');
    expect(restored?.clientState.queries).toMatchObject([
      { queryKey: UNSAVED_KEY, state: { data: [{ id: 'refusal' }] } },
    ]);
    expect(restored?.clientState.mutations).toEqual([]);
  } finally {
    tab.close();
  }
});

it.each([false, true])(
  'gives the last open and read one shared window (read stalls: %s)',
  async (stuck) => {
    vi.useFakeTimers();
    const raw = snapshot();
    const read = { onsuccess: () => {}, result: raw };
    const transaction = vi.fn(() => ({ objectStore: () => ({ get: () => read }) }));
    const requests = Array.from({ length: 3 }, () => ({
      onsuccess: () => {},
      result: { transaction, close: vi.fn() },
    }));
    let next = 0;
    const open = vi.fn(() => requests[next++]);
    vi.stubGlobal('indexedDB', { open });
    const device = createPersister();
    const client = new QueryClient();
    const ready = vi.fn();
    const restored = persistQueryClientRestore(persistOptions(client, device)).then(ready);
    await vi.advanceTimersByTimeAsync(5700);
    expect(open).toHaveBeenCalledTimes(3);
    for (const request of requests) request.onsuccess();
    await vi.advanceTimersByTimeAsync(1799);
    expect(ready).not.toHaveBeenCalled();
    if (!stuck) read.onsuccess();
    await vi.advanceTimersByTimeAsync(1);
    expect(ready).toHaveBeenCalledOnce();
    await restored;
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(transaction).toHaveBeenCalledWith('keyval', 'readonly');
    for (const request of requests) expect(request.result.close).toHaveBeenCalledOnce();
    if (stuck) read.onsuccess();
    await vi.advanceTimersByTimeAsync(10000);
    expect(open).toHaveBeenCalledTimes(3);
    expect(device.shared.lastSaveSucceeded()).toBe(!stuck);
    expect(client.getMutationCache().getAll()).toHaveLength(stuck ? 0 : 1);
    expect(unsavedWrites(client).map((w) => w.id)).toEqual(stuck ? [] : ['refusal']);
    client.clear();
  },
);
