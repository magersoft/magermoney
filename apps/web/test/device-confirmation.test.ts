import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { onlineManager } from '@tanstack/vue-query';
import { ref, shallowRef } from 'vue';
import { answeredOrParked } from '../src/shared/api/offline-write';
import { bindDeviceWrites, deviceWarning, retryDeviceWrites } from '../src/shared/api/device-save';

const stored = shallowRef(new Set<unknown>());
const save = vi.fn(async () => {});
let stop: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  onlineManager.setOnline(false);
  stored.value = new Set();
  save.mockReset();
  stop = bindDeviceWrites(save, (vars) => stored.value.has(vars));
});
afterEach(() => {
  stop();
  onlineManager.setOnline(true);
  vi.useRealTimers();
});

function press() {
  const vars = {};
  const request = Promise.withResolvers<string>();
  const done = vi.fn();
  const outcome = answeredOrParked(request.promise, {
    variables: ref(vars),
    isPaused: ref(true),
    failureReason: ref(null),
  });
  void outcome.then(done);
  return { vars, request, outcome, done };
}

it('only confirms a committed copy of this write, even across a timeout and retry', async () => {
  const disk = Promise.withResolvers<void>();
  save.mockReturnValueOnce(disk.promise);
  const a = press();
  stored.value = new Set([{}]);
  await vi.advanceTimersByTimeAsync(2999);
  expect(a.done).not.toHaveBeenCalled();
  expect(deviceWarning.value).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(deviceWarning.value).toBe(true);
  retryDeviceWrites();
  expect(deviceWarning.value).toBe(true);
  stored.value = new Set([a.vars]);
  expect(await a.outcome).toBe('parked');
  disk.resolve();
  await vi.runAllTimersAsync();
  expect(deviceWarning.value).toBe(false);
  expect(a.done).toHaveBeenCalledTimes(1);
});

it('keeps refused writes separate and retries only the local save', async () => {
  save.mockRejectedValueOnce(new Error('full'));
  const a = press();
  const b = press();
  await vi.advanceTimersByTimeAsync(1);
  expect(deviceWarning.value).toBe(true);
  stored.value = new Set([a.vars]);
  expect(await a.outcome).toBe('parked');
  expect(b.done).not.toHaveBeenCalled();
  const attempts = save.mock.calls.length;
  retryDeviceWrites();
  expect(save).toHaveBeenCalledTimes(attempts + 1);
  stored.value = new Set([a.vars, b.vars]);
  expect(await b.outcome).toBe('parked');
  expect(deviceWarning.value).toBe(false);
});

it('lets the server win, even if the device reports failure later', async () => {
  const disk = Promise.withResolvers<void>();
  save.mockReturnValueOnce(disk.promise);
  const a = press();
  await vi.advanceTimersByTimeAsync(3000);
  expect(deviceWarning.value).toBe(true);
  onlineManager.setOnline(true);
  a.request.resolve('sent');
  expect(await a.outcome).toBe('sent');
  expect(deviceWarning.value).toBe(false);
  disk.reject(new Error('full'));
  stored.value = new Set([a.vars]);
  await vi.runAllTimersAsync();
  expect(deviceWarning.value).toBe(false);
  expect(a.done).toHaveBeenCalledTimes(1);
});

it('backs off after refusal until a transaction actually commits', async () => {
  save.mockRejectedValue(new Error('full'));
  const a = press();
  await vi.advanceTimersByTimeAsync(0);
  expect(deviceWarning.value).toBe(true);
  for (const delay of [2000, 4000, 8000, 16000, 30000, 30000]) {
    const n = save.mock.calls.length;
    await vi.advanceTimersByTimeAsync(delay - 1);
    expect(save).toHaveBeenCalledTimes(n);
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledTimes(n + 1);
  }
  save.mockImplementationOnce(async () => {
    stored.value = new Set([a.vars]);
  });
  await vi.advanceTimersByTimeAsync(30000);
  expect(a.done).toHaveBeenCalledExactlyOnceWith('parked');
  expect(deviceWarning.value).toBe(false);
  await vi.advanceTimersByTimeAsync(60000);
  expect(save).toHaveBeenCalledTimes(8);
});

it('joins the ongoing flush on return and Retry, even after the warning', async () => {
  const disk = Promise.withResolvers<void>();
  save.mockRejectedValueOnce(new Error('full')).mockReturnValueOnce(disk.promise);
  const a = press();
  await vi.advanceTimersByTimeAsync(1);
  document.dispatchEvent(new Event('visibilitychange'));
  expect(save).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(60000);
  document.dispatchEvent(new Event('visibilitychange'));
  retryDeviceWrites();
  expect(save).toHaveBeenCalledTimes(2);
  expect(deviceWarning.value).toBe(true);
  stored.value = new Set([a.vars]);
  disk.resolve();
  expect(await a.outcome).toBe('parked');
  await vi.advanceTimersByTimeAsync(60000);
  expect(save).toHaveBeenCalledTimes(2);
});

it('stops retrying on a server answer or when the cache changes hands', async () => {
  save.mockRejectedValue(new Error('full'));
  const a = press();
  await vi.advanceTimersByTimeAsync(1);
  a.request.resolve('sent');
  expect(await a.outcome).toBe('sent');
  press();
  await vi.advanceTimersByTimeAsync(1);
  stop();
  document.dispatchEvent(new Event('visibilitychange'));
  await vi.advanceTimersByTimeAsync(60000);
  expect(save).toHaveBeenCalledTimes(2);
  expect(deviceWarning.value).toBe(false);
});
