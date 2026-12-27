/**
 * Public API of the auth module. Everything the rest of the app may know about
 * who is signed in passes through here.
 */
export type { SessionUser } from './domain/session';
export { safeRedirect } from './domain/redirect';
export { authGuard } from './application/auth-guard';
export { useSession, type Session } from './application/use-session';
export { useSessionStore } from './infrastructure/session-store';
export { deviceOwner } from './infrastructure/device-session';
export { default as SignInPage } from './ui/SignInPage.vue';
export { default as AuthCallbackPage } from './ui/AuthCallbackPage.vue';
export {
  createPinReset,
  PIN_RESET_KEY,
  usePinReset,
  type PinReset,
  type PinResetCancelError,
  type PinResetError,
  type PinResetState,
} from './application/pin-reset';
