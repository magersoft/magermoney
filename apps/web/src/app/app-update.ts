import { ref, type InjectionKey } from 'vue';
import type { QueryClient } from '@tanstack/vue-query';

const LAST_CHECK = 'magermoney:last-update-check';
const HOUR = 60 * 60 * 1000;

/** On returning to the app, share one explicit check per hour across windows. */
export function checkOnReturn(registration: ServiceWorkerRegistration) {
  let last = -Infinity;
  const check = () => {
    if (
      document.visibilityState !== 'visible' ||
      !navigator.onLine ||
      registration.installing ||
      registration.waiting
    )
      return;
    const now = Date.now();
    try {
      const stored = Number(localStorage.getItem(LAST_CHECK));
      if (stored > last && stored <= now) last = stored;
    } catch {
      /* Storage is optional. This window still observes the interval. */
    }
    if (last <= now && now - last < HOUR) return;
    last = now;
    try {
      localStorage.setItem(LAST_CHECK, String(now));
    } catch {
      /* Only this window knows the time. */
    }
    void registration.update().catch(() => undefined);
  };
  const show = (event: PageTransitionEvent) => {
    if (event.persisted) check();
  };
  document.addEventListener('visibilitychange', check);
  window.addEventListener('pageshow', show);
  return () => {
    document.removeEventListener('visibilitychange', check);
    window.removeEventListener('pageshow', show);
  };
}

/** Wait for control, not just for delivery of the skip-waiting message. */
function activate(worker: ServiceWorker): Promise<void> {
  const service = navigator.serviceWorker;
  return new Promise((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer);
      service.removeEventListener('controllerchange', finish);
      if (service.controller === worker) resolve();
      else reject(new Error('Update did not take control'));
    };
    const timer = setTimeout(finish, 15000);
    service.addEventListener('controllerchange', finish);
    worker.postMessage({ type: 'SKIP_WAITING' });
  });
}

/** One per window. A controller change in another window never grants consent here. */
export function createAppUpdate(client: QueryClient, save: () => Promise<void>) {
  const available = ref(false);
  const sending = ref(false);
  const busy = () => client.isMutating({ predicate: (m) => !m.state.isPaused }) > 0;
  let registration: ServiceWorkerRegistration | undefined;
  const offer = () => {
    if (available.value) return;
    available.value = true;
    const refresh = () => {
      sending.value = busy();
    };
    refresh();
    client.getMutationCache().subscribe(() => queueMicrotask(refresh));
  };
  return {
    available,
    sending,
    registered(_url: string, value?: ServiceWorkerRegistration) {
      if (!value) return;
      registration = value;
      checkOnReturn(value);
      if (value.waiting) offer();
      // A worker already waiting when the tab opened may be activated elsewhere.
      let controller = navigator.serviceWorker.controller;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (controller) offer();
        controller = navigator.serviceWorker.controller;
      });
    },
    offer,
    async apply(stillConfirmed: () => boolean) {
      if (!registration || busy()) return;
      if (registration.waiting) await activate(registration.waiting);
      // The queue may have resumed while the worker was activating.
      if (busy() || !stillConfirmed()) return;
      await save();
      if (!busy() && stillConfirmed()) window.location.reload();
    },
  };
}

export const APP_UPDATE: InjectionKey<ReturnType<typeof createAppUpdate>> = Symbol('app-update');
