import { createApp } from 'vue';
import { createPinia } from 'pinia';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { registerSW } from 'virtual:pwa-register';
import App from '@/app/App.vue';
import { i18n } from '@/app/i18n';
import { registerOfflineWrites } from '@/app/offline-writes';
import { cacheRestored, clientPersister, queryClient, replayOfflineMutations } from '@/app/query';
import { router } from '@/app/router';
import { startRouting } from '@/app/start-routing';
import { useSession } from '@/modules/auth';
import { createApiClient } from '@/shared/api/client';
import { API_KEY, OWNER_KEY } from '@/shared/api/use-api';
import '@/app/styles/index.css';

registerSW({ immediate: true });

const app = createApp(App).use(createPinia()).use(i18n);

const session = useSession();

const api = createApiClient(import.meta.env.VITE_API_URL, session.getAccessToken);

/** Who every request goes as; a write parked offline records it and refuses to travel under anyone else's token. */
const ownerId = () => session.user.value?.id ?? null;

app.provide(API_KEY, api);
app.provide(OWNER_KEY, ownerId);
// Before the plugin restores the cache: a restored write takes its code from these.
registerOfflineWrites(queryClient, api, ownerId);
app.use(VueQueryPlugin, { queryClient, clientPersister });

/**
 * The guard goes on before the router is installed — installing it is what
 * starts the first navigation — and the guard reads the stored session itself,
 * so a signed-in person is never bounced to sign-in on a cold start and an
 * anonymous one reaches sign-in instead of a home screen whose queries have
 * nothing to travel with. Mounting waits for the destination to settle.
 */
void startRouting(app, router, session).finally(() => {
  app.mount('#app');
  // Only now are both halves true: the persisted cache is back (paused
  // mutations included) and the session is known, so a write made offline can
  // go out with a token behind it.
  void cacheRestored
    .then(() => replayOfflineMutations(queryClient))
    .catch((error: unknown) => {
      console.error('Could not replay the writes made offline', error);
    });
});
