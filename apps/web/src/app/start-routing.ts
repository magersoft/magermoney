import type { App, Ref } from 'vue';
import type { Router } from 'vue-router';
import { TOAST_AUDIENCE_KEY } from '@magermoney/ui';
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
  closed?: Readonly<Ref<boolean>>,
  takeResetId?: () => string | undefined,
): Promise<void> {
  router.beforeEach(authGuard(session));
  app.use(router);
  // Whose app it is does not depend on the lock: `App.vue` keeps it off the page
  // while the lock is shut, and routing and the queue go on without it.
  app.provide(SHOWN_ACCOUNT_KEY, followSession(router, session, closed, takeResetId));
  // What a screen of one person says late is not for the next one (ADR 0017).
  app.provide(TOAST_AUDIENCE_KEY, () => session.user.value?.id ?? null);
  return router.isReady();
}
