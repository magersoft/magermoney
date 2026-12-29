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
    .mockResolvedValueOnce(
      Response.json({ publicKey: 'test', scheduled: true, current: { revision, preferences } }),
    )
    .mockResolvedValueOnce(Response.json({ revision: crypto.randomUUID(), preferences }));
  const { connection } = await import('@/shared/notifications/device');
  const api = { fetch };
  await Promise.all([
    connection(api, device.owner).load('ru'),
    connection(api, device.owner).load('ru'),
  ]);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(requestPermission).not.toHaveBeenCalled();
  expect(fetch.mock.calls[1]?.[0]).toBe('/push/save');
  expect(JSON.parse(fetch.mock.calls[1]?.[1].body)).toMatchObject({
    ...device,
    ...sub.toJSON(),
    revision,
  });
});

it('does not make the next person wait for the offline cancellation to finish', async () => {
  const device = {
    id: crypto.randomUUID(),
    owner: crypto.randomUUID(),
    revoke: crypto.randomUUID(),
  };
  localStorage.setItem(DEVICE, JSON.stringify(device));
  let resolve!: (response: Response) => void;
  const pending = new Promise<Response>((done) => {
    resolve = done;
  });
  vi.stubGlobal('fetch', () => pending);
  const leaving = disconnect(null);
  try {
    const done = await Promise.race([
      leaving.then(() => true),
      new Promise((resolve) => setTimeout(() => resolve(false), 100)),
    ]);
    expect(done).toBe(true);
    expect(localStorage.getItem(DEVICE)).toBeNull();
    expect(localStorage.getItem('mm:notifications:cancel')).not.toBeNull();
  } finally {
    resolve(Response.json({ previous: null }));
    await leaving;
  }
});
it('cancels the old subscription when the server key is replaced', async () => {
  const device = {
    id: crypto.randomUUID(),
    owner: crypto.randomUUID(),
    revoke: crypto.randomUUID(),
  };
  localStorage.setItem(DEVICE, JSON.stringify(device));
  const unsubscribe = vi.fn(async () => true);
  const sub = {
    options: { applicationServerKey: new Uint8Array([0]).buffer },
    unsubscribe,
    toJSON: () => ({}),
  };
  vi.stubGlobal('navigator', {
    serviceWorker: {
      getRegistration: async () => ({ pushManager: { getSubscription: async () => sub } }),
    },
  });
  vi.stubGlobal('Notification', { permission: 'granted' });
  const revoke = vi.fn(async () => Response.json({ previous: null }));
  vi.stubGlobal('fetch', revoke);
  const prefs = {
    hour: 10,
    zone: 'UTC',
    locale: 'ru',
    balances: true,
    expenses: true,
    payday: true,
    details: false,
  };
  const current = { revision: crypto.randomUUID(), preferences: prefs };
  const fetch = vi.fn(async (path: string) =>
    Response.json(
      path === '/push/state' ? { publicKey: 'different', scheduled: false, current } : current,
    ),
  );
  const { connection } = await import('@/shared/notifications/device');
  expect(await connection({ fetch }, device.owner).load('ru')).toBeNull();
  expect(unsubscribe).toHaveBeenCalledOnce();
  expect(revoke).toHaveBeenCalledOnce();
});

it('remembers a missing server subscription across page loads for this owner only', async () => {
  const device = {
    id: crypto.randomUUID(),
    owner: crypto.randomUUID(),
    revoke: crypto.randomUUID(),
  };
  localStorage.setItem(DEVICE, JSON.stringify(device));
  const unsubscribe = vi.fn(async () => true);
  vi.stubGlobal('navigator', {
    serviceWorker: {
      getRegistration: async () => ({
        pushManager: { getSubscription: async () => ({ options: {}, unsubscribe }) },
      }),
    },
  });
  vi.stubGlobal('fetch', async () => Response.json({ previous: null }));
  const api = {
    fetch: async () => Response.json({ publicKey: 'test', scheduled: true, current: null }),
  };
  const { connection } = await import('@/shared/notifications/device');
  const load = async (owner: string) => {
    const client = connection(api, owner);
    expect(await client.load('ru')).toBeNull();
    return client.lost;
  };
  expect(await load(device.owner)).toBe(true);
  expect(unsubscribe).toHaveBeenCalledOnce();
  await disconnect(device.owner);
  expect(await load(device.owner)).toBe(true);
  expect(await load(crypto.randomUUID())).toBe(false);
  await disconnect(null);
  expect(await load(device.owner)).toBe(false);
});
