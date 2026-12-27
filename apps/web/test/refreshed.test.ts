import { afterEach, describe, expect, it } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { onlineManager, QueryClient, QueryObserver } from '@tanstack/vue-query';
import { dropFromList, putInList } from '../src/shared/api/answered.js';
import { refreshed } from '../src/shared/api/refreshed.js';

const KEY = ['things'];
const list = [{ id: 'a', name: 'A' }];

afterEach(() => onlineManager.setOnline(true));

/** A list on screen whose second reading is answered by hand. */
async function onScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let reads = 0;
  let answer!: (value: unknown) => void;
  let fail!: (reason: unknown) => void;
  const observer = new QueryObserver(client, {
    queryKey: KEY,
    queryFn: () =>
      ++reads === 1
        ? Promise.resolve(list)
        : new Promise((resolve, reject) => ([answer, fail] = [resolve, reject])),
  });
  const stop = observer.subscribe(() => undefined);
  await flushPromises();
  let done = false;
  void refreshed(client, KEY).then(() => (done = true));
  await flushPromises();
  return { stop, done: () => done, answer: () => answer(list), fail: () => fail(new Error()) };
}

describe('reading again what a write changed', () => {
  it('is waited for: the next screen opens on the answer', async () => {
    const read = await onScreen();
    expect(read.done()).toBe(false);
    read.answer();
    await flushPromises();
    expect(read.done()).toBe(true);
    read.stop();
  });

  it('is not waited for once it has failed', async () => {
    const read = await onScreen();
    read.fail();
    await flushPromises();
    expect(read.done()).toBe(true);
    read.stop();
  });

  it('is not waited for without a connection', async () => {
    const read = await onScreen();
    expect(read.done()).toBe(false);
    onlineManager.setOnline(false);
    await flushPromises();
    expect(read.done()).toBe(true);
    read.stop();
  });
});

describe('the answer to a write in its list', () => {
  const holding = (data?: typeof list) => {
    const client = new QueryClient();
    if (data) client.setQueryData(KEY, data);
    return { client, now: () => client.getQueryData(KEY) };
  };

  it('takes the place of the record it is about, or comes last', () => {
    const { client, now } = holding([...list, { id: 'b', name: 'B' }]);
    putInList(client, KEY, { id: 'a', name: 'Новое' });
    putInList(client, KEY, { id: 'c', name: 'C' });
    expect(now()).toEqual([
      { id: 'a', name: 'Новое' },
      { id: 'b', name: 'B' },
      { id: 'c', name: 'C' },
    ]);
    dropFromList(client, KEY, 'b');
    expect(now()).toHaveLength(2);
  });

  it('does not pass one record for a list that was never read', () => {
    const { client, now } = holding();
    putInList(client, KEY, list[0]!);
    dropFromList(client, KEY, 'a');
    expect(now()).toBeUndefined();
  });
});
