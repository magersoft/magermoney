import { persistQueryClientRestore } from '@tanstack/query-persist-client-core';
import { dehydrate, QueryClient } from '@tanstack/vue-query';
import { afterEach, expect, it, vi } from 'vitest';
import { createPersister, persistOptions } from '../src/app/query';
import { UNSAVED_KEY, unsavedWrites } from '../src/shared/api/unsaved-writes';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function snapshot() {
  const source = new QueryClient();
  source.setQueryData(UNSAVED_KEY, [{ id: 'refusal' }]);
  const write = source.getMutationCache().build(source, { mutationKey: ['parked'] });
  const state = dehydrate(source, { shouldDehydrateMutation: () => true });
  state.mutations[0]!.state = { ...write.state, status: 'pending', isPaused: true };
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
    const open = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(retry);
    vi.stubGlobal('indexedDB', { open });
    const client = new QueryClient();
    const device = createPersister();
    const options = persistOptions(client, device);
    const remove = vi.spyOn(options.persister, 'removeClient');
    const ready = vi.fn();
    const restored = persistQueryClientRestore(options).then(ready);
    await vi.advanceTimersByTimeAsync(3000);
    expect(open).toHaveBeenCalledTimes(2);
    if (!stuck) {
      retry.onsuccess();
      await vi.advanceTimersByTimeAsync(0);
      read.onsuccess();
    }
    await vi.advanceTimersByTimeAsync(3000);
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
    await expect(gate).rejects.toThrow('Device cache unavailable');
    await ready;
    expect(claim).not.toHaveBeenCalled();
  } finally {
    stop();
    client.clear();
  }
});
