/**
 * How one tab tells the others that the person signed out. The auth SDK
 * forwards its own `SIGNED_OUT` to every tab, but that event is the same for a
 * session that merely lapsed, and a lapse must not clear the device (ADR 0011).
 * Only the tab where the person pressed "Sign out" knows it was them, so it
 * says so here, and every other tab clears its cache as that one did.
 *
 * Its name is stored nowhere, but every open tab must agree on it.
 */
export const SIGN_OUT_CHANNEL = 'magermoney:sign-out';

let channel: BroadcastChannel | undefined;

/** One channel per tab: a channel never hears its own messages, so a tab is not told what it just did. */
const open = (): BroadcastChannel | undefined => {
  // Absent in some test environments and very old browsers; then there is no other tab to tell.
  if (typeof BroadcastChannel === 'undefined') return undefined;
  channel ??= new BroadcastChannel(SIGN_OUT_CHANNEL);
  return channel;
};

/** Tells every other open tab that the person signed out. */
export function announceSignOut(): void {
  open()?.postMessage('signed-out');
}

/** Calls `listener` when the person signs out in another tab. */
export function onSignOutElsewhere(listener: () => void): void {
  open()?.addEventListener('message', () => {
    listener();
  });
}
