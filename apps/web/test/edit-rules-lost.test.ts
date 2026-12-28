import { beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '../src/shared/api/client.js';
import {
  deletionOver,
  editOver,
  RecordChangedError,
  sendDeletion,
  sendEdit,
} from '../src/shared/api/edits.js';
import { clearClientCaches } from '../src/shared/cache/client-caches.js';

/**
 * How a refusal is weighed is a file of its own, and a file may not come. Then nobody
 * knows what was changed, so nothing goes over the newer record (TASK-175).
 */
vi.mock('../src/shared/api/edit-conflict.js', () => {
  throw new TypeError('Failed to fetch dynamically imported module');
});

const seen = { id: '1', name: 'Car', targetAmount: '200', currency: 'USD', version: '1' };
const refusal = () =>
  new ApiError(409, 'record_changed', 'x', undefined, undefined, undefined, {
    ...seen,
    targetAmount: '777',
    version: '2',
  });
const failure = (run: Promise<unknown>) =>
  run.then(
    () => undefined,
    (e: unknown) => e,
  );

beforeEach(async () => {
  await clearClientCaches();
});

it.each<[string, (send: (version: string | undefined) => Promise<object>) => Promise<unknown>]>([
  ['deletes nothing', (send) => sendDeletion(deletionOver('goals/1', seen), send)],
  [
    'writes nothing',
    (send) => {
      const input = { targetAmount: '300' };
      return sendEdit(editOver('goals/1', seen, input), input, (_, version) => send(version));
    },
  ],
])('%s over the newer one, and hands the refusal on', async (_, run) => {
  const send = vi.fn((version: string | undefined) =>
    version === '1' ? Promise.reject(refusal()) : Promise.resolve({}),
  );
  const e = await failure(run(send));
  expect(send.mock.calls).toEqual([['1']]);
  expect(e).toMatchObject({ code: 'record_changed' });
  expect(e).not.toBeInstanceOf(RecordChangedError);
});
