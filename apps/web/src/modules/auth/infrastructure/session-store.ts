import type { Session } from '@supabase/supabase-js';
import { defineStore } from 'pinia';
import { onScopeDispose, ref, watch } from 'vue';
import type { SessionUser } from '../domain/session';
import { tokenClaims } from '@/shared/api/token-claims';
import { caught } from '@/shared/errors/caught';
import type { PrivacySession } from '@/shared/privacy';
import { clearClientCaches } from '@/shared/cache/client-caches';
import { onSignOutElsewhere } from './sign-out-channel';
import { deviceSession, sessionKey } from './device-session';
import { readSession, supabase } from './supabase';

/** Extract before dispatching actions: a token must never reach Pinia subscribers. */
export function providerSessionId(session: { user: { id: string }; access_token: string } | null) {
  const claims = tokenClaims(session?.access_token ?? null);
  const id = claims?.sub === session?.user.id ? claims?.session_id : null;
  return typeof id === 'string' && id ? id : null;
}

/**
 * Who is signed in, kept in sync with the provider. This is UI state — the app
 * shell, the guard and the API client all read it — so Pinia is the right home;
 * nothing here is a business rule.
 */
export const useSessionStore = defineStore('session', () => {
  const user = ref<SessionUser | null>(null);
  const localOnly = ref(false);
  const ready = ref(false);
  // One snapshot so a synchronous watcher cannot pair a new owner with an old session.
  const identity = ref<PrivacySession | null>(null);
  function identify(owner: string | undefined, sessionId: string | null) {
    if (sessionId && identity.value?.owner === owner && identity.value?.sessionId === sessionId)
      return;
    identity.value = owner ? { owner, sessionId } : null;
  }
  /**
   * Whether the session ended without the person signing out in this tab: it
   * ran out, was revoked on another device, or this tab found it gone when it
   * asked for a token. The sign-in screen says so, and the router takes the
   * person there (`followSession`). Read off `user` itself rather than off the
   * SDK's event, so any way the person goes missing counts. Cleared when
   * someone signs in, and when another tab says the person signed out there.
   */
  const lapsed = ref(false);
  let signingOut = false;

  watch(
    user,
    (now, before) => {
      if (now) lapsed.value = false;
      else if (before && !signingOut) lapsed.value = true;
    },
    // As the session changes, before the router or a screen reacts to it.
    { flush: 'sync' },
  );

  /**
   * Runs the person's own sign-out, so the end of the session it causes is
   * not taken for a lapse. The SDK clears the session inside `end`, so the
   * mark has to be up before it starts.
   */
  const endedByPerson = async <T>(end: () => Promise<T>): Promise<T> => {
    signingOut = true;
    try {
      return await end();
    } finally {
      signingOut = false;
    }
  };

  const adopt = (
    u: { id: string; email?: string | undefined } | null | undefined,
    sessionId: string | null = null,
  ): void => {
    identify(u?.id, sessionId);
    user.value = u ? { id: u.id, email: u.email ?? null } : null;
  };

  const events = new AbortController();
  onScopeDispose(() => events.abort());
  let started: Promise<void> | undefined;

  /**
   * Read the stored session once, then follow the provider. Awaited by the
   * guard, so the first navigation already knows whether it is allowed.
   *
   * It never rejects. Reading the stored session can fail on its own — blocked
   * storage, a private window, a corrupt entry — and a navigation left hanging
   * on a rejected promise would show nothing at all. Being treated as signed
   * out is recoverable; a blank page is not.
   */
  const init = (cacheOwner?: () => Promise<string | undefined>): Promise<void> => {
    started ??= (async () => {
      try {
        const { auth } = supabase();
        let change = 0;
        let persisted = !!deviceSession();
        function current(session: Session | null) {
          const id = providerSessionId(session);
          // A BroadcastChannel event can trail a storage event. Once this
          // device used persistent auth, only its current session may win.
          const saved = deviceSession();
          persisted ||= !!saved;
          if (
            session &&
            persisted &&
            (!saved || saved.user.id !== session.user.id || saved.sessionId !== id)
          )
            return;
          change++;
          adopt(session?.user, id);
          localOnly.value = false;
        }
        const {
          data: { subscription },
        } = auth.onAuthStateChange((event, session) => {
          // A failed refresh produces an empty INITIAL_SESSION. Our explicit
          // read below owns that decision, including the cache owner check.
          if (event !== 'INITIAL_SESSION') current(session);
        });
        events.signal.addEventListener('abort', () => subscription.unsubscribe());
        const read = async () => {
          const start = ++change;
          const result = await readSession(cacheOwner);
          if (change !== start) return;
          if ('session' in result) return current(result.session);
          const saved = deviceSession();
          if (!saved?.expired || saved.user.id !== result.owner) return current(null);
          persisted = true;
          localOnly.value = true;
          adopt(saved.user, saved.sessionId);
        };
        const options = { signal: events.signal };
        window.addEventListener(
          'storage',
          (event) => {
            if (event.key !== null && event.key !== sessionKey) return;
            const saved = deviceSession();
            // Withdraw the old PIN grant immediately, without ending the
            // same person's session while the provider read is in flight.
            if (!saved || saved.user.id !== identity.value?.owner) current(null);
            else identify(saved.user.id, saved.sessionId);
            if (saved) void read();
          },
          options,
        );
        window.addEventListener(
          'online',
          () => {
            if (localOnly.value) void read();
          },
          options,
        );
        // The person signed out there: the end this tab already heard was theirs, not a lapse.
        onSignOutElsewhere(() => {
          // A frozen tab hears it late, once someone has signed in again and
          // may have writes parked here. The word is not about them.
          if (user.value && deviceSession()?.user.id === user.value.id) return;
          lapsed.value = false;
          void clearClientCaches(false);
        });
        await read();
      } catch (error) {
        caught(error, 'Could not restore the session');
        console.error('Could not restore the session; starting signed out');
        adopt(null);
      }
      ready.value = true;
    })();
    return started;
  };

  /**
   * Takes the session as the device holds it when it is not the person this
   * tab follows: someone else, or nobody. The SDK says the same with an event,
   * but a tab frozen in the background hears it late, and by then a write may
   * be on its way with the new person's token (ADR 0014).
   */
  const follow = (
    u: { id: string; email?: string | undefined } | null,
    sessionId: string | null,
  ): void => {
    if ((u?.id ?? null) !== (user.value?.id ?? null)) adopt(u, sessionId);
    // A read of the same anonymous session id is not a new sign-in. SDK
    // events still go through adopt, withdrawing grants when identity is unclear.
    else if (sessionId !== identity.value?.sessionId) identify(u?.id, sessionId);
  };

  /**
   * The provider ends whatever session the device holds. A tab that missed a
   * change of person must not end theirs, so whoever is about to end the session
   * asks here first: `true` when it is someone else's, and this tab follows them
   * instead (ADR 0017).
   */
  const followNextPerson = (): boolean => {
    const holder = deviceSession();
    if (!holder || !identity.value || holder.user.id === identity.value.owner) return false;
    follow(holder.user, holder.sessionId);
    return true;
  };

  function localIdentity() {
    const saved = deviceSession();
    return saved &&
      saved.user.id === identity.value?.owner &&
      saved.sessionId === identity.value.sessionId
      ? identity.value
      : null;
  }

  return {
    user,
    identity,
    localOnly,
    localIdentity,
    ready,
    lapsed,
    init,
    endedByPerson,
    follow,
    followNextPerson,
  };
});
