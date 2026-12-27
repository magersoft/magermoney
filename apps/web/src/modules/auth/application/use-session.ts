import { err, ok, type Result } from 'neverthrow';
import { storeToRefs } from 'pinia';
import type { Ref } from 'vue';
import type { SessionUser } from '../domain/session';
import { safeRedirect } from '../domain/redirect';
import { clearClientCaches } from '@/shared/cache/client-caches';
import { announceSignOut } from '../infrastructure/sign-out-channel';
import { deviceSession, sessionKey } from '../infrastructure/device-session';
import { supabase } from '../infrastructure/supabase';
import { providerSessionId, useSessionStore } from '../infrastructure/session-store';

/**
 * The callback carries the destination, because the round trip goes through an
 * e-mail client or Google and nothing else survives it. A sign-in begun for a
 * forgotten PIN carries the number of that request too (`createPinReset`).
 */
const callbackUrl = (redirect?: string, resetId?: string): string => {
  const url = new URL('/auth/callback', location.origin);
  const safe = safeRedirect(redirect);
  if (safe) url.searchParams.set('redirect', safe);
  if (resetId) url.searchParams.set('reset', resetId);
  return url.href;
};

export interface Session {
  user: Ref<SessionUser | null>;
  ready: Ref<boolean>;
  lapsed: Ref<boolean>;
  /**
   * Settles once the stored session has been read, whatever the answer. The
   * guard awaits it before it decides; every later call is the same settled
   * promise, so asking costs nothing.
   */
  whenReady(): Promise<void>;
  /** `keepTab` when leaving this one would lose what only it holds: Google opens in another. */
  signInWithGoogle(redirect?: string, keepTab?: boolean, resetId?: string): Promise<void>;
  signInWithMagicLink(
    email: string,
    redirect?: string,
    resetId?: string,
  ): Promise<Result<void, Error>>;
  /**
   * Says whether it ended the session. `false` when the device is already
   * someone else's: their session stays, and this tab follows it (ADR 0017).
   */
  signOut(): Promise<boolean>;
  getAccessToken(stillCurrent?: () => boolean): Promise<string | null>;
}

/**
 * Signing in and out, as the screens need it. Errors from the provider come
 * back as a `Result` rather than a throw: a wrong e-mail is an outcome the
 * sign-in form has to render, not an exception.
 */
export function useSession(cacheOwner?: () => Promise<string | undefined>): Session {
  const store = useSessionStore();
  const { user, ready, lapsed } = storeToRefs(store);

  return {
    user,
    ready,
    lapsed,
    whenReady: () => store.init(cacheOwner),
    signInWithGoogle: async (redirect?: string, keepTab = false, resetId?: string) => {
      // Opened within the press itself: after an answer the browser would block it.
      const other = keepTab ? window.open('', '_blank') : null;
      const { data, error } = await supabase().auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: callbackUrl(redirect, resetId),
          skipBrowserRedirect: other !== null,
        },
      });
      if (error) {
        other?.close();
        throw error;
      }
      if (!other) return;
      other.opener = null;
      other.location.href = data.url;
    },
    signInWithMagicLink: async (email: string, redirect?: string, resetId?: string) => {
      try {
        const { error } = await supabase().auth.signInWithOtp({
          email,
          options: { emailRedirectTo: callbackUrl(redirect, resetId) },
        });
        return error ? err(error) : ok(undefined);
      } catch (error) {
        // The SDK throws when the device cannot store its half of the link.
        return err(error instanceof Error ? error : new Error(String(error)));
      }
    },
    signOut: async () => {
      // The provider ends whatever session the device holds. A tab that missed
      // a change of person must not end theirs, nor clear their writes.
      const holder = deviceSession();
      if (holder && store.identity && holder.user.id !== store.identity.owner) {
        store.follow(holder.user, holder.sessionId);
        return false;
      }
      // Theirs, so not a lapse: nobody is sent to sign-in with an explanation they do not need.
      await store.endedByPerson(async () => {
        const before = store.identity;
        const { error } = await supabase().auth.signOut();
        // An expired session can fail before the SDK gets to its local cleanup.
        if (error && before && store.identity === before) {
          const saved = deviceSession();
          if (saved?.sessionId === before.sessionId && saved.user.id === before.owner)
            localStorage.removeItem(sessionKey);
          store.follow(null, null);
        }
      });
      // Nothing the previous account fetched may survive into the next one on
      // this device, here or in any other open tab. Only this path clears: a
      // session that lapsed without the person signing out leaves the writes
      // parked on the device for them (ADR 0011).
      await clearClientCaches();
      announceSignOut();
      return true;
    },
    getAccessToken: async (stillCurrent) => {
      const before = store.identity;
      const saved = deviceSession();
      if (before && saved === undefined) return null;
      if (store.localOnly || (!navigator.onLine && saved?.expired)) {
        if (!store.localIdentity() && (!stillCurrent || stillCurrent())) store.follow(null, null);
        return null;
      }
      const { data, error } = await supabase().auth.getSession();
      // A late read must never reclaim the cache after a switch, sign-out or newer wake.
      if (before !== store.identity || (stillCurrent && !stillCurrent())) return null;
      // Every tab reads the token from the store they share, so reading it is
      // also how this one learns who is signed in on the device now. A session
      // that failed to refresh is still there, offline most of all: the empty
      // answer that comes with the error says nothing about who is.
      if (!error) store.follow(data.session?.user ?? null, providerSessionId(data.session));
      return data.session?.access_token ?? null;
    },
  };
}
