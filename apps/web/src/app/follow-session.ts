import { nextTick, readonly, ref, watch, type InjectionKey, type Ref } from 'vue';
import type { Router } from 'vue-router';
import { useToast } from '@magermoney/ui';
import { safeRedirect, type Session } from '@/modules/auth';
import { i18n } from './i18n';

/**
 * Whose app the signed-in screen is built for: the account it shows, or `null`
 * while it is being replaced by someone else's. `App.vue` keys the app on it,
 * so a new account gets a new app: nothing a component holds — a query's last
 * answer, a draft, an open sheet — carries over from the previous one.
 */
export const SHOWN_ACCOUNT_KEY: InjectionKey<Readonly<Ref<string | null>>> =
  Symbol('mm:shown-account');

/**
 * Keeps the open screen in step with the session. The guard decides only when
 * the person navigates; a session changes under a screen that stays put.
 *
 * - The session lapsed (it ran out, or was revoked on another device): the
 *   person goes to sign-in at once, carrying the screen they were on. A screen
 *   left open would show answers nobody may fetch any more, and a form saved on
 *   it would wait for a session with its button spinning (ADR 0015). The form
 *   goes with the screen; its write is held on the device and goes out after
 *   sign-in (ADR 0011), and the sign-in screen says so. The app goes before the
 *   move, not with it: a form's "leave without saving?" is a guard on the router
 *   that only unmounting takes off, and there is nobody to answer it.
 *   "Forgot PIN" ends the session the same way, and its number goes along so
 *   that only a sign-in begun here can take the lock off (ADR 0024).
 * - Someone signed in while sign-in is open, as happens when the e-mailed link
 *   opens in another tab: this one goes back where it was headed too. Someone
 *   other than the person the lapse took from there goes home (ADR 0017).
 * - Someone else's session turned up where this tab's person was, with nobody
 *   signed in between: a phone woke a tab it had frozen while one person
 *   signed out and another in, or the tab read the other person's token on its
 *   next request (ADR 0014). The cache is theirs already (`claimCache`), but
 *   the screen still holds what it was showing, a form half typed, a sheet
 *   left open. So the whole app goes, and is built again for the new person on
 *   their home (ADR 0017). The screen changed without anyone touching it, so
 *   a toast says whose account is here now: the new person learns why, and the
 *   previous one, back at the tab, that it is no longer theirs. Behind a lock
 *   it waits: until it opens, the screen does not say whose it is.
 *
 * Not on the person's own sign-out: the screen that did it goes to sign-in
 * itself, with nothing to come back to. Not off a public screen either: sign-in
 * and the callback are where a session is made, and the callback leaves on its
 * own once it has one.
 *
 * Each target differs from where the person is, so no write here is a no-op
 * that would still cancel a navigation in progress.
 *
 * Returns whose app the screen is built for (`SHOWN_ACCOUNT_KEY`).
 */
export function followSession(
  router: Router,
  session: Session,
  closed: Readonly<Ref<boolean>> = ref(false),
  takeResetId?: () => string | undefined,
): Readonly<Ref<string | null>> {
  const shown = ref<string | null>(session.user.value?.id ?? null);
  /** Whose screen is at this address. It outlives `shown`, which is empty between two apps. */
  let owner = shown.value;
  const show = (id: string) => (shown.value = owner = id);
  const { toast } = useToast();
  const { t } = i18n.global;

  watch(session.lapsed, async (lapsed) => {
    const here = router.currentRoute.value;
    if (!lapsed || here.meta.public) return;
    const left = owner;
    const reset = takeResetId?.();
    shown.value = null;
    await nextTick();
    await router.replace({
      name: 'sign-in',
      query: { redirect: here.fullPath, ...(reset && { reset }) },
    });

    // A session can return on either side of the auth guard. Sign-in may
    // have opened, or the guard may already have followed its old redirect.
    const returned = session.user.value?.id;
    const landed = router.currentRoute.value;
    if (!returned) return;
    if (landed.name === 'sign-in') void router.replace(returned === left ? here.fullPath : '/');
    else if (returned !== left && landed.fullPath === here.fullPath && landed.path !== '/')
      void router.replace('/');
  });

  watch(session.user, (now, before) => {
    const here = router.currentRoute.value;
    if (!now || before || here.name !== 'sign-in') return;
    const theirs = !owner || owner === now.id;
    void router.replace((theirs && safeRedirect(here.query.redirect)) || '/');
  });

  watch(
    () => session.user.value?.id ?? null,
    async (now, before) => {
      // Nobody now: the rules above take the screen away, or the screen takes itself.
      if (now === null) return;
      // A lapse can briefly clear the session while the old screen is
      // still here. A different owner needs a new app even across that gap.
      if ((before === null && (!owner || owner === now)) || router.currentRoute.value.meta.public) {
        show(now);
        return;
      }
      // The previous person's app goes first, and its route guards with it: a
      // form's "leave without saving?" would otherwise ask the new person about
      // the previous one's draft.
      shown.value = null;
      await nextTick();
      if (router.currentRoute.value.path !== '/') await router.replace('/');
      // Someone else again in the meantime: their own turn builds their app.
      if (session.user.value?.id !== now) return;
      show(now);
      const email = session.user.value.email;
      const stop = watch(
        [closed, session.user],
        ([shut, user]) => {
          if (shut && user?.id === now) return;
          queueMicrotask(() => stop());
          if (user?.id === now)
            toast(() => (email ? t('auth.switched', { email }) : t('auth.switchedNoEmail')));
        },
        { immediate: true },
      );
    },
  );

  return readonly(shown);
}
