import { routeComponent } from '@/shared/layout/route-fallback';

/**
 * The PIN and the passkey of this device (ADR 0024). Import the module on
 * demand, never statically: its cryptography is for those who have a lock or
 * are setting one up. The screens are files of their own, so the lock screen
 * does not wait for them.
 */
export { createDeviceLock, type PinResult } from './application/device-lock';
export type { PasskeyResult } from './application/passkeys';
/** The routed settings of the lock. */
export const DeviceLockPage = routeComponent(() => import('./ui/DeviceLockPage.vue'));
/**
 * Turning the PIN on, limits and all, for another flow (the first-run setup).
 * Goes inside the account's app. Emits `done` once the PIN is on; the screen
 * closes then, and the flow is where it was after the person has opened it.
 */
export const PinSetup = routeComponent(() => import('./ui/PinSetup.vue'));
