import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { SessionUser } from '../domain/session';
import { clearClientCaches } from '@/shared/cache/client-caches';
import { onSignOutElsewhere } from './sign-out-channel';
import { supabase } from './supabase';

/**
 * Who is signed in, kept in sync with the provider. This is UI state — the app
 * shell, the guard and the API client all read it — so Pinia is the right home;
 * nothing here is a business rule.
 */
export const useSessionStore = defineStore('session', () => {
  const user = ref<SessionUser | null>(null);
  const ready = ref(false);

  const adopt = (u: { id: string; email?: string | undefined } | null | undefined): void => {
    user.value = u ? { id: u.id, email: u.email ?? null } : null;
  };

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
  const init = (): Promise<void> => {
    started ??= (async () => {
      try {
        const { data } = await supabase().auth.getSession();
        adopt(data.session?.user);
        /*
         * `SIGNED_OUT` here clears nothing. The SDK sends it alike for the
         * person signing out and for a session that lapsed — revoked on another
         * device, or simply run out — and a lapse must leave the writes parked
         * on the device for the person to come back to (ADR 0011). The person
         * signing out is `signOut()`, which clears the device itself, and
         * another tab's `signOut()`, which says so on its own channel.
         */
        supabase().auth.onAuthStateChange((_event, session) => {
          adopt(session?.user);
        });
        onSignOutElsewhere(() => void clearClientCaches());
      } catch (error) {
        console.error('Could not restore the session; starting signed out', error);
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
  const follow = (u: { id: string; email?: string | undefined } | null): void => {
    if ((u?.id ?? null) !== (user.value?.id ?? null)) adopt(u);
  };

  return { user, ready, init, follow };
});
