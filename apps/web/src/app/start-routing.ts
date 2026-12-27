import { computed, type App, type Ref } from 'vue';
import type { Router } from 'vue-router';
import { authGuard, type Session } from '@/modules/auth';
import { followSession, SHOWN_ACCOUNT_KEY } from './follow-session';

/**
 * Puts the guard on the router and then installs it, in that order and nowhere
 * else, because the order is the whole point.
 *
 * Installing the router is what starts the first navigation, and vue-router
 * collects its `beforeEach` guards inside it — one microtask later. A guard
 * registered after `app.use(router)` therefore never sees the navigation the
 * person actually arrived on: home renders to someone with no session, every
 * query on it goes out without a token, and the screen shows a load error
 * instead of the way in.
 *
 * Resolves once the destination is settled, so nothing is mounted over a route
 * that is about to be replaced by sign-in.
 *
 * From then on the route follows the session while a screen stays open
 * (`followSession`): a lapse takes the person to sign-in, and a sign-in on
 * another tab brings them back.
 */
export function startRouting(
  app: App,
  router: Router,
  session: Session,
  locked?: Readonly<Ref<boolean>>,
  takeResetId?: () => string | undefined,
): Promise<void> {
  router.beforeEach(authGuard(session));
  app.use(router);
  const shown = followSession(router, session, takeResetId);
  // Keep the account subtree unmounted until the device lock has been read
  // and, when configured, unlocked. Routing and queue replay stay independent.
  app.provide(
    SHOWN_ACCOUNT_KEY,
    computed(() => (locked?.value ? null : shown.value)),
  );
  return router.isReady();
}
