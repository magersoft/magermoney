import { watch } from 'vue';
import type { Router } from 'vue-router';
import { safeRedirect, type Session } from '@/modules/auth';

/**
 * Keeps the open screen in step with the session. The guard decides only when
 * the person navigates; a session changes under a screen that stays put.
 *
 * - The session lapsed (it ran out, or was revoked on another device): the
 *   person goes to sign-in at once, carrying the screen they were on. A screen
 *   left open would show answers nobody may fetch any more, and a form saved on
 *   it would wait for a session with its button spinning (ADR 0015). The form
 *   goes with the screen; its write is held on the device and goes out after
 *   sign-in (ADR 0011), and the sign-in screen says so.
 * - Someone signed in while sign-in is open, as happens when the e-mailed link
 *   opens in another tab: this one goes back where it was headed too.
 *
 * Not on the person's own sign-out: the screen that did it goes to sign-in
 * itself, with nothing to come back to. Not off a public screen either: sign-in
 * and the callback are where a session is made, and the callback leaves on its
 * own once it has one.
 *
 * Each target differs from where the person is, so no write here is a no-op
 * that would still cancel a navigation in progress.
 */
export function followSession(router: Router, session: Session): void {
  watch(session.lapsed, (lapsed) => {
    const here = router.currentRoute.value;
    if (!lapsed || here.meta.public) return;
    void router.replace({ name: 'sign-in', query: { redirect: here.fullPath } });
  });

  watch(session.user, (now, before) => {
    const here = router.currentRoute.value;
    if (!now || before || here.name !== 'sign-in') return;
    void router.replace(safeRedirect(here.query.redirect) ?? '/');
  });
}
