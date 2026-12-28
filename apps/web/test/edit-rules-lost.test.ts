import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DOMWrapper, enableAutoUnmount, flushPromises } from '@vue/test-utils';
import { RECORD_VERSION_HEADER } from '@magermoney/contracts';
import ru from '../src/locales/ru.json';
import RecordBalanceSheet from '../src/modules/accounts/ui/RecordBalanceSheet.vue';
import { ApiError } from '../src/shared/api/client.js';
import { editOver, RecordChangedError, sendEdit } from '../src/shared/api/edits.js';
import { clearClientCaches } from '../src/shared/cache/client-caches.js';
import { acc, apiOf, json, mountAt } from './fixtures/income-mount.js';
import { versionedServer } from './fixtures/versioned-server.js';

/**
 * What weighs a refused edit is a file of its own, and a file may not come (ADR 0031).
 * Then nobody can tell whether the two changes part, so nothing is written over the
 * other one, and nothing is said to be saved.
 */
const { toast, asked } = vi.hoisted(() => ({ toast: vi.fn(), asked: vi.fn() }));
vi.mock('../src/shared/api/edit-conflict.js', () => {
  asked();
  throw new TypeError('Failed to fetch dynamically imported module: x');
});
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast }) };
});

const ACCOUNT = '33333333-3333-4333-8333-333333333333';
const entry = {
  id: '22222222-2222-4222-8222-222222222222',
  accountId: ACCOUNT,
  amount: '100',
  recordedAt: '2026-09-11T00:00:00.000Z',
  origin: 'manual' as const,
  transferId: null,
  inflowId: null,
  note: null,
};
const PATH = `/balances/${entry.id}`;

afterEach(() => {
  document.body.innerHTML = '';
});
/* Before the page is emptied: hooks run from the last one up. */
enableAutoUnmount(afterEach);
beforeEach(async () => {
  toast.mockClear();
  asked.mockClear();
  await clearClientCaches();
});

/** One write of an edit, as a module of the app sends it. */
const writeTo =
  (server: ReturnType<typeof versionedServer>) =>
  async (input: object, version: string | undefined) => {
    const response = await server.edit(PATH, {
      method: 'PATCH',
      headers: version === undefined ? {} : { [RECORD_VERSION_HEADER]: version },
      body: JSON.stringify(input),
    });
    const body = (await response.json()) as { code: string; message: string; current: object };
    if (response.ok) return body as object;
    const { code, message, current } = body;
    throw new ApiError(response.status, code, message, undefined, undefined, undefined, current);
  };
const failure = (run: Promise<unknown>) =>
  run.then(
    (answer) => ({ answer }),
    (error: unknown) => error,
  );

it('the refusal stands as the server gave it, and the value of the other device stays', async () => {
  const server = versionedServer({ [PATH]: entry });
  const stamp = editOver('balances/1', server.row(PATH)!, { amount: '110' });
  server.elsewhere(PATH, { amount: '120' });
  const error = await failure(sendEdit(stamp, { amount: '110' }, writeTo(server)));
  expect(error).toMatchObject({ status: 409, code: 'record_changed' });
  /* Nobody has weighed it, so it does not say what the two part in. */
  expect(error).not.toBeInstanceOf(RecordChangedError);
  expect(asked).toHaveBeenCalled();
  expect(server.row(PATH)).toMatchObject({ amount: '120' });
  expect(server.landed).toHaveLength(1);
});

it('an edit after another does not go over what somebody else has written in between', async () => {
  const server = versionedServer({ [PATH]: entry });
  const seen = server.row(PATH)!;
  const first = editOver('balances/2', seen, { note: 'mine' });
  const second = editOver('balances/2', seen, { amount: '110' });
  /* The first says what is there by now, so its answer has the amount of another device in it. */
  server.elsewhere(PATH, { note: 'mine', amount: '120' });
  await sendEdit(first, { note: 'mine' }, writeTo(server));
  const error = await failure(sendEdit(second, { amount: '110' }, writeTo(server)));
  expect(error).toMatchObject({ code: 'record_changed' });
  expect(server.row(PATH)).toMatchObject({ amount: '120', note: 'mine' });
});

it('the sheet stays open with what was typed, and says that it is not saved', async () => {
  const server = versionedServer({ [PATH]: entry });
  const fetch = apiOf((path, init) => {
    if (init?.method === 'PATCH') return server.edit(path, init);
    return path === '/accounts' ? json([acc(ACCOUNT, 'USD')]) : undefined;
  });
  const { wrapper } = await mountAt(RecordBalanceSheet, '/', fetch, {
    props: { open: true, accountId: ACCOUNT, entry: server.row(PATH) as never },
  });
  await flushPromises();
  const page = new DOMWrapper(document.body);
  const amount = () => page.get<HTMLInputElement>('[data-slot="quick-action-amount"] input');
  server.elsewhere(PATH, { amount: '120' });
  await amount().setValue('110');
  await page.get('[data-slot="quick-action-confirm"]').trigger('click');
  await vi.waitFor(() => expect(toast).toHaveBeenCalledTimes(1));
  expect((toast.mock.calls[0]![0] as () => string)()).toBe(ru.errors.recordChanged);
  expect(amount().element.value).toBe('110');
  expect(wrapper.getComponent(RecordBalanceSheet).emitted('update:open')).toBeUndefined();
  expect(server.row(PATH)).toMatchObject({ amount: '120' });
});
