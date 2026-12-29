import { it, expect, vi, afterEach } from 'vitest';
import { availability, disconnect, flushCancellation, DEVICE } from '@/shared/notifications/device';
afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});
it('explains why this browser cannot subscribe without asking', () => {
  expect(availability(true, false, true, false, 'default')).toBe('install');
  expect(availability(true, true, false, true, 'granted')).toBe('offline');
  expect(availability(false, false, true, false, 'default')).toBe('unsupported');
  expect(availability(true, true, true, true, 'denied')).toBe('denied');
  expect(availability(false, false, true, true, 'default')).toBeNull();
});
it('unsubscribes locally and retries only the cancellation after offline sign-out', async () => {
  const unsubscribe = vi.fn(async () => true);
  const request = vi
    .fn()
    .mockRejectedValueOnce(new Error())
    .mockResolvedValue({ ok: true, json: async () => ({ previous: null }) });
  vi.stubGlobal('fetch', request);
  vi.stubGlobal('navigator', {
    serviceWorker: {
      getRegistration: async () => ({
        pushManager: { getSubscription: async () => ({ unsubscribe }) },
      }),
    },
  });
  const device = {
    id: crypto.randomUUID(),
    owner: crypto.randomUUID(),
    revoke: crypto.randomUUID(),
  };
  localStorage.setItem(DEVICE, JSON.stringify(device));
  await disconnect();
  expect(unsubscribe).toHaveBeenCalledOnce();
  expect(localStorage.getItem(DEVICE)).toBeNull();
  await flushCancellation();
  await flushCancellation();
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[1]?.[1].body).toBe(JSON.stringify(device));
});
it('keeps the subscription when a fresh query cache is claimed by the same person', async () => {
  const device = {
    id: crypto.randomUUID(),
    owner: crypto.randomUUID(),
    revoke: crypto.randomUUID(),
  };
  localStorage.setItem(DEVICE, JSON.stringify(device));
  const request = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ previous: null }) });
  vi.stubGlobal('fetch', request);
  await disconnect(device.owner);
  expect(localStorage.getItem(DEVICE)).toBe(JSON.stringify(device));
  expect(request).not.toHaveBeenCalled();
  await disconnect(crypto.randomUUID());
  expect(localStorage.getItem(DEVICE)).toBeNull();
  expect(request).toHaveBeenCalledOnce();
});
it('sends replacement encryption keys under the saved revision without a permission prompt', async () => {
  const device = {
    id: crypto.randomUUID(),
    owner: crypto.randomUUID(),
    revoke: crypto.randomUUID(),
  };
  localStorage.setItem(DEVICE, JSON.stringify(device));
  const preferences = {
    balances: true,
    payday: true,
    expenses: false,
    details: false,
    hour: 11,
    locale: 'ru',
    zone: 'UTC',
  };
  const revision = crypto.randomUUID();
  const sub = {
    options: {},
    toJSON: () => ({
      endpoint: 'https://web.push.apple.com/updated',
      keys: { auth: 'changed', p256dh: 'changed' },
    }),
  };
  const requestPermission = vi.fn();
  vi.stubGlobal('Notification', { permission: 'granted', requestPermission });
  vi.stubGlobal('navigator', {
    serviceWorker: {
      getRegistration: async () => ({ pushManager: { getSubscription: async () => sub } }),
    },
  });
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ publicKey: 'test', current: { revision, preferences } }))
    .mockResolvedValueOnce(Response.json({ revision: crypto.randomUUID(), preferences }));
  const { connection } = await import('@/shared/notifications/device');
  await connection({ fetch }, device.owner).load('ru');
  expect(requestPermission).not.toHaveBeenCalled();
  expect(fetch.mock.calls[1]?.[0]).toBe('/push/save');
  expect(JSON.parse(fetch.mock.calls[1]?.[1].body)).toMatchObject({
    ...device,
    ...sub.toJSON(),
    revision,
  });
});
