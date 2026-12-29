import { expect, it, vi, afterEach } from 'vitest';

vi.mock('workbox-core', () => ({ clientsClaim: vi.fn() }));
vi.mock('workbox-precaching', () => ({
  precacheAndRoute: vi.fn(),
  cleanupOutdatedCaches: vi.fn(),
}));
vi.mock('workbox-routing', () => ({}));
afterEach(() => vi.unstubAllGlobals());
it('rejects foreign click destinations, focuses a running client and opens a window only on cold start', async () => {
  const origin = 'https://example.org';
  const openWindow = vi.fn();
  const focus = vi.fn(async () => {});
  const postMessage = vi.fn();
  const matchAll = vi.fn().mockResolvedValue([]);
  const handlers: Record<string, (e: unknown) => void> = {};
  vi.stubGlobal('self', {
    location: { origin },
    clients: { matchAll, openWindow },
    addEventListener: (type: string, handler: (e: unknown) => void) => {
      handlers[type] = handler;
    },
  });
  const path = '../sw/sw.ts';
  await import(path);
  const click = async (navigate: string) => {
    const work: Promise<unknown>[] = [];
    handlers.notificationclick!({
      notification: { close: vi.fn(), data: { navigate } },
      waitUntil: (p: Promise<unknown>) => work.push(p),
    });
    await Promise.all(work);
  };
  await click('https://elsewhere.example/plan');
  expect(openWindow).not.toHaveBeenCalled();
  await click(origin + '/accounts?old=1');
  expect(openWindow).toHaveBeenCalledWith(origin + '/accounts?old=1');
  matchAll.mockResolvedValue([{ url: origin + '/', focus, postMessage }]);
  await click(origin + '/accounts?old=1');
  expect(focus).toHaveBeenCalledOnce();
  expect(postMessage).toHaveBeenCalledWith({ type: 'push-action', path: '/accounts?old=1' });
  expect(openWindow).toHaveBeenCalledOnce();
});
