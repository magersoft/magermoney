import { cacheNames, clientsClaim } from 'workbox-core';
import { cleanupOutdatedCaches, getCacheKeyForURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { serveShell } from './shell';

declare const self: ServiceWorkerGlobalScope;

/**
 * The whole worker is this one file. WebKit strands an install when the page
 * leaves between the download of `sw.js` and the `install` event, and every
 * `importScripts` stretches that gap by a trip to the server (ADR 0021).
 */

// Never skip waiting unasked. The window that confirmed the update asks.
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') void self.skipWaiting();
  // Older NetworkFirst workers ignore this probe. Only the controlling worker
  // can answer on the port the page sent it (ADR 0028).
  if (event.data === 'private-reads') event.ports[0]?.postMessage('shell-only');
});

// Include the first visit among the clients an update waits for.
clientsClaim();

// Windows opened before TASK-231 still import their own sender on reconnect.
// Keep that exact public module before Workbox prunes the previous manifest.
// Its imports are already in the window. New builds have no separate sender.
const legacyCache = 'legacy-spend-sender';
const legacySender = (url: URL) =>
  url.origin === self.location.origin &&
  !url.search &&
  /^\/assets\/send-spend-[\w-]+\.js$/.test(url.pathname);

async function keepLegacySender() {
  const shell = await caches.open(cacheNames.precache);
  for (const key of await shell.keys()) {
    if (!legacySender(new URL(key.url))) continue;
    const script = await shell.match(key);
    if (script) await (await caches.open(legacyCache)).put(key, script);
  }
}

// Register before Workbox: its default route would otherwise take '/' as
// well as the scripts and styles. Never retry a private URL or cache a reply.
if (import.meta.env.PROD) {
  self.addEventListener('install', (event) => {
    // A missing old cache must never prevent this version from installing.
    if (self.registration.active) event.waitUntil(keepLegacySender().catch(() => undefined));
  });
  registerRoute(
    ({ url, request }) => request.destination === 'script' && legacySender(url),
    async ({ request }) =>
      (await caches.match(request, { cacheName: legacyCache })) ?? fetch(request),
  );
  registerRoute(new NavigationRoute(() => serveShell('/index.html', true)));
  registerRoute(
    ({ url }) => !!getCacheKeyForURL(url.href),
    ({ request }) => serveShell(request, false),
  );
}

// Keep the usual install, activation and remaining URL variations.
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();

// Declarative Web Push can display the same envelope without a worker (ADR 0037).
// Older engines require a visible notification on every push, even malformed ones.
self.addEventListener('push', (event) => {
  let body = '',
    navigate = '/';
  try {
    const message = event.data?.json()?.notification;
    const url = new URL(message.navigate);
    if (url.origin === self.location.origin) {
      navigate = url.href;
      if (typeof message.body === 'string') body = message.body;
    }
  } catch {
    /* Keep the neutral visible fallback. */
  }
  event.waitUntil(self.registration.showNotification('Magermoney', { body, data: { navigate } }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.navigate ?? '/', self.location.origin);
  if (url.origin !== self.location.origin || url.pathname.startsWith('//')) return;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window' });
      const client = windows.find(
        (w) => new URL(w.url).origin === self.location.origin && w.frameType !== 'nested',
      );
      if (!client) return self.clients.openWindow(url.href);
      await client.focus();
      client.postMessage({ type: 'push-action', path: url.pathname + url.search });
    })(),
  );
});
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    self.clients.matchAll({ type: 'window' }).then((windows) => {
      for (const client of windows) client.postMessage('refresh-subscription');
    }),
  );
});
