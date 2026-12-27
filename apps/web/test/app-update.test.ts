import { afterEach, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/vue-query';
import { checkOnReturn, createAppUpdate } from '../src/app/app-update.js';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.removeItem('magermoney:last-update-check');
});

it('checks only on a visible online return, at most once per hour even after reopening', () => {
  vi.useFakeTimers();
  const update = vi.fn(async () => {});
  const registration = { update } as unknown as ServiceWorkerRegistration;
  const back = () => document.dispatchEvent(new Event('visibilitychange'));
  const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  const stop = checkOnReturn(registration);
  back();
  visible.mockReturnValue('visible');
  back();
  expect(update).not.toHaveBeenCalled();
  online.mockReturnValue(true);
  back();
  expect(update).toHaveBeenCalledTimes(1);
  stop();
  const stopAgain = checkOnReturn(registration);
  vi.advanceTimersByTime(3599999);
  back();
  expect(update).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1);
  back();
  expect(update).toHaveBeenCalledTimes(2);
  stopAgain();
});

it('never refreshes a window when consent is withdrawn while flushing the queue', async () => {
  const qc = new QueryClient();
  let confirmed = true;
  const save = vi.fn(async () => {
    confirmed = false;
  });
  const update = createAppUpdate(qc, save);
  const service = new EventTarget();
  vi.stubGlobal('navigator', { serviceWorker: service });
  update.registered('/sw.js', {} as ServiceWorkerRegistration);
  const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {});
  await update.apply(() => confirmed);
  expect(save).toHaveBeenCalledOnce();
  expect(reload).not.toHaveBeenCalled();
});
