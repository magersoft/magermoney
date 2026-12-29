import {
  PushHistory,
  PushConfig,
  PushDevice,
  PushState,
  type Preferences,
} from '@magermoney/contracts/push';
import { parse, type ApiClient } from '@/shared/api/client';

export const DEVICE = 'mm:notifications';
// Only two calendar dates, never an identity or an endpoint. Re-enabling on
// the same installation must not cause another reminder that day.
const HISTORY = 'mm:notifications:dates';
const SYNCED = 'mm:notifications:synced';
// The shell may notice a missing server row before Settings opens.
const LOST = 'mm:notifications:lost';
const CANCEL = 'mm:notifications:cancel';
type Device = ReturnType<typeof PushDevice.parse>;
type State = ReturnType<typeof PushState.parse>;

export function availability(
  ios: boolean,
  installed: boolean,
  online: boolean,
  supported: boolean,
  permission: NotificationPermission,
) {
  if (ios && !installed) return 'install';
  if (!supported) return 'unsupported';
  if (!online) return 'offline';
  return permission === 'denied' ? 'denied' : null;
}

export function problem() {
  const ios =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return availability(
    ios,
    matchMedia('(display-mode: standalone)').matches ||
      !!(navigator as Navigator & { standalone?: boolean }).standalone,
    navigator.onLine,
    !!navigator.serviceWorker && !!window.PushManager && !!window.Notification,
    window.Notification?.permission ?? 'default',
  );
}
function stored() {
  const value = localStorage.getItem(DEVICE);
  return value ? PushDevice.parse(JSON.parse(value)) : null;
}
let cancelling: { raw: string; pending: Promise<boolean> } | undefined;
export function flushCancellation() {
  const raw = localStorage.getItem(CANCEL);
  if (!raw) return Promise.resolve(true);
  if (cancelling?.raw === raw) return cancelling.pending;
  const pending = cancel(raw).finally(() => {
    if (cancelling?.pending === pending) cancelling = undefined;
  });
  cancelling = { raw, pending };
  return pending;
}
async function cancel(raw: string) {
  try {
    const response = await fetch(import.meta.env.VITE_API_URL + '/push/revoke', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: raw,
      redirect: 'error',
      keepalive: true,
      signal: AbortSignal.timeout(6000),
    });
    if (response.ok && localStorage.getItem(CANCEL) === raw) {
      const { previous } = await response.json();
      if (previous) localStorage.setItem(HISTORY, JSON.stringify(PushHistory.parse(previous)));
      localStorage.removeItem(CANCEL);
    }
    return response.ok;
  } catch {
    return false;
  }
}
export async function disconnect(nextOwner?: string | null) {
  if (nextOwner !== undefined && localStorage.getItem(LOST) !== nextOwner)
    localStorage.removeItem(LOST);
  const device = stored();
  if (!device) return flushCancellation();
  if (device.owner === nextOwner) return true;
  localStorage.setItem(CANCEL, JSON.stringify(device));
  localStorage.removeItem(DEVICE);
  localStorage.removeItem(SYNCED);
  const remote = flushCancellation();
  const registration = await navigator.serviceWorker?.getRegistration();
  const sub = await registration?.pushManager?.getSubscription();
  if (sub) await sub.unsubscribe();
  for (const n of (await registration?.getNotifications?.()) ?? []) n.close();
  // The account transition must wait for local cleanup only. keepalive and
  // the persisted cancellation cover a slow server or a page that goes away.
  return nextOwner === undefined ? remote : true;
}
function fresh(owner: string): Device {
  return { id: crypto.randomUUID(), owner, revoke: crypto.randomUUID() };
}
const base64 = (key: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(key)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
async function signature(sub: PushSubscription, revision: string) {
  const { endpoint, keys } = sub.toJSON();
  return base64(
    await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(JSON.stringify([endpoint, keys, revision])),
    ),
  );
}
export class PushUnavailable extends Error {}
type Snapshot = {
  device: Device;
  current: State | null;
  publicKey: string;
  scheduled: boolean;
  preferences: Preferences | null;
};
// Visibility and network recovery reach both the shell and the settings page.
// They must share a single read-and-repair, including its new revision.
const loading = new WeakMap<ApiClient, Map<string, Promise<Snapshot>>>();
export function connection(api: ApiClient, owner: string) {
  let device = fresh(owner);
  let current: State | null = null;
  let publicKey = '';
  let scheduled = false;
  const post = (path: string, data: object) =>
    api.fetch('/push/' + path, { method: 'POST', owner, body: JSON.stringify(data) });
  async function save(sub: PushSubscription, preferences: Preferences) {
    if (stored()?.id !== device.id) throw new Error('Device changed');
    const { endpoint, keys } = sub.toJSON();
    current = await parse(
      await post('save', {
        ...device,
        endpoint,
        keys,
        preferences,
        revision: current?.revision ?? null,
        previous: PushHistory.safeParse(JSON.parse(localStorage.getItem(HISTORY) ?? 'null')).data,
      }),
      PushState,
    );
    if (stored()?.id !== device.id) {
      // Registration crossed a sign-out.
      await fetch(import.meta.env.VITE_API_URL + '/push/revoke', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(device),
        keepalive: true,
      });
      throw new Error('Device changed');
    }
    localStorage.removeItem(LOST);
    localStorage.setItem(SYNCED, await signature(sub, current.revision));
    return current.preferences;
  }
  async function load(locale: Preferences['locale']) {
    const key = owner + ':' + locale;
    const entries = loading.get(api) ?? new Map<string, Promise<Snapshot>>();
    loading.set(api, entries);
    let work = entries.get(key);
    if (!work) {
      work = read(locale)
        .then((preferences) => ({ device, current, publicKey, scheduled, preferences }))
        .finally(() => entries.delete(key));
      entries.set(key, work);
    }
    const result = await work;
    ({ device, current, publicKey, scheduled } = result);
    return result.preferences;
  }
  async function read(locale: Preferences['locale']) {
    const existing = stored();
    if (existing && existing.owner !== owner) await disconnect();
    if (!(await flushCancellation())) throw new Error('Cancellation pending');
    device = stored() ?? fresh(owner);
    const response = await post('state', device);
    if (
      response.status === 503 &&
      (
        await response
          .clone()
          .json()
          .catch(() => null)
      )?.code === 'NOT_CONFIGURED'
    )
      throw new PushUnavailable();
    const config = await parse(response, PushConfig);
    scheduled = config.scheduled;
    publicKey = config.publicKey;
    current = config.current;
    if (!stored() || stored()?.id !== device.id) return null;
    const sub = await (
      await navigator.serviceWorker.getRegistration()
    )?.pushManager.getSubscription();
    const key = sub?.options.applicationServerKey;
    if (
      !sub ||
      !current ||
      Notification.permission !== 'granted' ||
      (key && base64(key) !== publicKey)
    ) {
      // A manual switch-off or account change may have won the race.
      if (stored()?.id !== device.id) return null;
      if (!current) localStorage.setItem(LOST, owner);
      await disconnect();
      current = null;
      device = fresh(owner);
      return null;
    }
    const preferences = {
      ...current.preferences,
      locale,
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    };
    // The browser may have replaced the endpoint or encryption keys while no page was open.
    if (
      current.preferences.locale === locale &&
      current.preferences.zone === preferences.zone &&
      localStorage.getItem(SYNCED) === (await signature(sub, current.revision))
    )
      return preferences;
    return save(sub, preferences);
  }
  async function enable(preferences: Preferences) {
    if (
      Notification.permission !== 'granted' &&
      (await Notification.requestPermission()) !== 'granted'
    )
      return null;
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration?.active) throw new Error('Worker unavailable');
    if (stored()) throw new Error('Device changed');
    device = fresh(owner);
    current = null;
    localStorage.setItem(DEVICE, JSON.stringify(device));
    try {
      const prior = await registration.pushManager.getSubscription();
      if (prior) await prior.unsubscribe();
      const sub = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: publicKey,
      });
      return await save(sub, preferences);
    } catch (e) {
      if (stored()?.id === device.id) await disconnect();
      throw e;
    }
  }
  return {
    load,
    get lost() {
      return localStorage.getItem(LOST) === owner;
    },
    get scheduled() {
      return scheduled;
    },
    enable,
    async change(preferences: Preferences) {
      const sub = await (
        await navigator.serviceWorker.getRegistration()
      )?.pushManager.getSubscription();
      if (!sub) throw new Error('Subscription lost');
      return save(sub, preferences);
    },
    async test() {
      return (await post('test', device)).ok;
    },
  };
}
export async function refresh(api: ApiClient, owner: string | null, locale: string) {
  await flushCancellation();
  if (!owner || !stored()) return;
  if (stored()?.owner !== owner || window.Notification?.permission === 'denied') {
    await disconnect();
    return;
  }
  if (!problem()) await connection(api, owner).load(locale === 'en' ? 'en' : 'ru');
}
