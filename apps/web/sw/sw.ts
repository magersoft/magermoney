import { clientsClaim } from 'workbox-core';
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';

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

// Only the precached shell. Private answers never pass through here.
precacheAndRoute(self.__WB_MANIFEST);
// Untested: does nothing until a Workbox upgrade renames the cache (ADR 0021).
cleanupOutdatedCaches();
// The dev server precaches nothing, and binding to a missing page would throw.
if (import.meta.env.PROD) {
  registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html')));
}
