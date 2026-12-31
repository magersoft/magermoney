import { caught, seen, takeCaught } from '@/shared/errors/caught';
import { createApp, h, watch, shallowRef, type Component } from 'vue';
import { createPinia } from 'pinia';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { registerSW } from 'virtual:pwa-register';
import { APP_UPDATE, createAppUpdate } from '@/app/app-update';
import App from '@/app/App.vue';
import StorageError from '@/app/StorageError.vue';
import { i18n } from '@/app/i18n';
import { UNLOCK_METHODS_KEY } from '@/app/lock-gate';
import { registerOfflineWrites } from '@/app/offline-writes';
import { bindPrivacy } from '@/app/privacy';
import {
  CacheUnavailable,
  cacheRestored,
  clientPersister,
  persister,
  queryClient,
  saveNow,
  sendInTurns,
  thisTab,
} from '@/app/query';
import { router } from '@/app/router';
import { bindCacheToSession } from '@/app/session-cache';
import { startRouting } from '@/app/start-routing';
import UnlockMethods from '@/app/UnlockMethods.vue';
import { clearStrandedInstall } from '@/app/stranded-install';
import {
  createPinReset,
  deviceOwner,
  PIN_RESET_KEY,
  useSession,
  useSessionStore,
} from '@/modules/auth';
import { CACHE_OWNER_KEY } from '@/shared/api/cache-owner';
import { createApiClient } from '@/shared/api/client';
import { watchReads } from '@/shared/api/connection';
import { DEVICE_SAVE_KEY, bindDeviceWrites } from '@/shared/api/device-save';
import { API_KEY, OWNER_KEY } from '@/shared/api/use-api';
import '@/app/styles/fonts';
import { onAccountChange, dropLegacyApiCache } from '@/shared/cache/client-caches';
import { keepToday } from '@/shared/dates/today';
import { stylesApplied } from '@/shared/layout/start-wait';
import { PRIVACY_KEY } from '@/shared/privacy';
import '@/app/styles/index.css';

/** By then the first screen has asked for its files and its data. */
const AFTER_START = 2_000;

let root: Component = App;
const app = createApp(() => h(root))
  .use(createPinia())
  .use(i18n);

if (import.meta.env.VITE_SENTRY_DSN) {
  app.config.errorHandler = (error) => {
    // What Vue does by itself where nobody listens.
    console.error(error);
    caught(error);
  };
  seen.route = () => router.currentRoute.value.matched.at(-1)?.path;
  // With what the router could not open there is no current route yet.
  router.onError((error) => caught(error));
}

const update = createAppUpdate(queryClient, async () => {
  await persister.flush();
  if (!persister.shared.lastSaveSucceeded()) throw new Error('Cache save failed');
});
app.provide(APP_UPDATE, update);
void dropLegacyApiCache();
void clearStrandedInstall().then(() =>
  registerSW({
    immediate: true,
    onRegisteredSW: update.registered,
    onNeedRefresh: update.offer,
    // Another window may activate the worker. Only the confirming one reloads.
    onNeedReload: update.offer,
  }),
);

const auth = useSessionStore();
const session = useSession(() =>
  cacheRestored.then(
    () => queryClient.getQueryData<string>(CACHE_OWNER_KEY),
    () => undefined,
  ),
);
const privacy = bindPrivacy(session);
app.onUnmount(keepToday());
app.provide(PRIVACY_KEY, privacy);
seen.closed = () => privacy.closed.value;
const pinReset = createPinReset(privacy);
app.provide(PIN_RESET_KEY, pinReset);
app.provide(UNLOCK_METHODS_KEY, UnlockMethods);
app.onUnmount(privacy.dispose);

/** Who every request goes as; a write parked offline records it and refuses to travel under anyone else's token. */
const ownerId = () => session.user.value?.id ?? null;

// Local reading requires a matching claim already on disk. A fresh token
// lets the normal claim and replay run, including when connectivity returns.
const sendingOwner = () => (auth.localOnly ? null : ownerId());
const api = createApiClient(
  import.meta.env.VITE_API_URL,
  session.getAccessToken,
  ownerId,
  watchReads(queryClient),
);

app.provide(API_KEY, api);
const notifications = () => import('@/shared/notifications/device');
onAccountChange(async () => {
  if (localStorage.getItem('mm:notifications') || localStorage.getItem('mm:notifications:lost'))
    await (await notifications()).disconnect(ownerId());
});
function refreshNotifications() {
  try {
    if (localStorage.getItem('mm:notifications') || localStorage.getItem('mm:notifications:cancel'))
      void notifications()
        .then((m) => m.refresh(api, ownerId(), i18n.global.locale.value))
        .catch(() => undefined);
  } catch {
    /* Storage can be unavailable during startup. */
  }
}
window.addEventListener('online', refreshNotifications);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshNotifications();
});
// A running window owns its draft. Use its router and leave guard after
// unlocking. An open sheet takes priority over an incoming action.
const pendingAction = shallowRef<{ owner: string; path: string }>();
watch(
  [pendingAction, privacy.closed, ownerId],
  ([action, closed, owner]) => {
    if (!action) return;
    if (closed && owner === action.owner) return;
    pendingAction.value = undefined;
    if (owner === action.owner && !document.querySelector('[role=dialog],[role=alertdialog]'))
      void router.push(action.path).catch(() => undefined);
  },
  { flush: 'post' },
);
navigator.serviceWorker?.addEventListener('message', (e) => {
  const owner = ownerId();
  if (
    e.data?.type === 'push-action' &&
    owner &&
    typeof e.data.path === 'string' &&
    /^\/(?![\/\\])/.test(e.data.path)
  )
    pendingAction.value = { owner, path: e.data.path };
  if (e.data === 'refresh-subscription') refreshNotifications();
});
app.provide(OWNER_KEY, ownerId);
app.onUnmount(
  bindDeviceWrites(
    async () => {
      await saveNow();
      if (!persister.shared.lastSaveSucceeded()) throw new Error('Device save failed');
    },
    (variables) =>
      // An optimistic patch can stamp the same variables a second time.
      // Wait for that snapshot too, or Home restores the previous balance.
      queryClient
        .getMutationCache()
        .getAll()
        .some(
          ({ state }) =>
            state.variables === variables &&
            persister.shared.hasStored(variables, state.submittedAt),
        ),
  ),
);
app.provide(DEVICE_SAVE_KEY, { succeeded: persister.shared.lastSaveSucceeded, save: saveNow });
// A refused save means this tab missed a change of session. Reading the token
// is how a tab catches up (ADR 0014), and the open screen goes with it (ADR 0017).
persister.shared.followDevice({
  read: deviceOwner,
  changed: () => void session.getAccessToken().catch(() => undefined),
});
// Before the plugin restores the cache: a restored write takes its code from these.
registerOfflineWrites(queryClient, api, ownerId);
// The tabs on the device take turns at the queue; the first turn waits for the claim.
const stopTurns = sendInTurns(queryClient, persister, thisTab, sendingOwner);
app.use(VueQueryPlugin, { queryClient, clientPersister });
/**
 * The writes wait while nobody is signed in, and the cache is claimed for
 * whoever signs in — kept if it was theirs, emptied of a previous account's
 * otherwise — before their parked writes go out (ADR 0011).
 */
const cacheClaimed = bindCacheToSession(queryClient, sendingOwner, cacheRestored);

/**
 * The guard goes on before the router is installed — installing it is what
 * starts the first navigation — and the guard reads the stored session itself,
 * so a signed-in person is never bounced to sign-in on a cold start and an
 * anonymous one reaches sign-in instead of a home screen whose queries have
 * nothing to travel with. Mounting waits for the destination to settle, and
 * for the restored cache to be claimed: a screen mounted before that could
 * show the answers a lapsed session of another account left behind.
 */
// Start the provider in parallel. Until storage is readable, a missing
// owner must not redirect the original URL to sign-in, even on a late reply.
void session.whenReady();
const routing = cacheRestored.then(() =>
  startRouting(app, router, session, privacy.closed, pinReset.takeId).catch((error: unknown) => {
    caught(error);
    console.error('Initial navigation failed', error instanceof Error ? error.name : 'unknown');
  }),
);
void Promise.all([routing, cacheClaimed])
  .catch((error: unknown) => {
    if (!(error instanceof CacheUnavailable)) throw error;
    caught(error, 'Device cache unavailable');
    // Do not wait for the router or the interrupted transaction to finish.
    stopTurns();
    thisTab?.close();
    root = StorageError;
  })
  .finally(async () => {
    await stylesApplied();
    app.mount('#app');
    refreshNotifications();
    if (import.meta.env.VITE_SENTRY_DSN)
      setTimeout(
        () =>
          import('@/app/after-start').then(
            ({ startReports }) =>
              startReports(queryClient, {
                dsn: import.meta.env.VITE_SENTRY_DSN,
                release: __APP_VERSION__,
                environment: __APP_ENVIRONMENT__,
              }),
            // Then this visit reports nothing.
            () => takeCaught(() => undefined),
          ),
        AFTER_START,
      );
  });
