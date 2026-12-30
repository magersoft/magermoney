import { afterEach, describe, expect, it } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { onlineManager, QueryClient, QueryObserver } from '@tanstack/vue-query';
import { dropFromList, putInList } from '../src/shared/api/answered.js';
import { refreshed, reread } from '../src/shared/api/refreshed.js';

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

  it('stands in its place where the list is shown as it comes', () => {
    const { client, now } = holding([list[0]!, { id: 'c', name: 'C' }]);
    putInList(client, KEY, { id: 'b', name: 'B' }, (a, b) => a.name.localeCompare(b.name));
    expect(now()).toMatchObject([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
  });

  it('does not pass one record for a list that was never read', () => {
    const { client, now } = holding();
    putInList(client, KEY, list[0]!);
    dropFromList(client, KEY, 'a');
    expect(now()).toBeUndefined();
  });
});

describe('a write that has settled', () => {
  /** Two lists on screen whose second readings never come. */
  async function silentLists() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const reads = { own: 0, other: 0 };
    const stops = (['own', 'other'] as const).map((key) =>
      new QueryObserver(client, {
        queryKey: [key],
        queryFn: () => (++reads[key] === 1 ? list : new Promise(() => undefined)),
      }).subscribe(() => undefined),
    );
    await flushPromises();
    const settled = async (failure: unknown, unknown?: string[][]) => {
      let done = false;
      void reread(client, undefined, failure, {
        answered: [['own']],
        ...(unknown ? { unknown } : {}),
      }).then(() => (done = true));
      await flushPromises();
      return done;
    };
    return { reads, settled, stop: () => stops.forEach((stop) => stop()) };
  }

  it('is over with its answer: the list is read behind it', async () => {
    const { reads, settled, stop } = await silentLists();
    expect(await settled(null)).toBe(true);
    expect(reads).toEqual({ own: 2, other: 1 });
    stop();
  });

  it('waits for a list the answer says nothing about', async () => {
    const { reads, settled, stop } = await silentLists();
    expect(await settled(null, [['other']])).toBe(false);
    expect(reads).toEqual({ own: 2, other: 2 });
    stop();
  });

  it('waits for every list after a refusal', async () => {
    const { settled, stop } = await silentLists();
    expect(await settled(new Error('refused'))).toBe(false);
    stop();
  });
});
