<script setup lang="ts">
/**
 * The composition root's only view. Signed-out routes render bare: showing the
 * app's navigation to someone who cannot follow it is an invitation to a
 * redirect, so sign-in and the auth callback get the page and nothing else.
 *
 * Everything else is one account's app (`AccountApp`), keyed on whose it is:
 * when someone else's session turns up under an open screen, the previous
 * person's app goes and a new one is built for the new person (ADR 0017).
 * Between the two there is nothing to show, so nothing is shown. The key holds
 * however the account changes, even with no gap: a session that lapsed and
 * came back as someone else before the tab reached sign-in.
 *
 * With a device lock, that app leaves the page while the lock is shut, and
 * `LockScreen` stands in its place (ADR 0024). `KeepAlive` holds the app in
 * memory, so a draft and the write it waits for are there afterwards, and
 * `usePrivateLayer` takes along what it drew outside its own tree. It goes for
 * good when the account changes or the session ends: the key and the branch are
 * on `KeepAlive`, which drops what it held.
 *
 * `MotionConfig` is here because `reduced-motion="user"` has to be set once for
 * the whole tree. It stills only motion-v's shorthands (`x`, `y`, `scale`) and
 * layout animation; the presets in `@magermoney/ui` animate a `transform`
 * string it lets through, so they answer the setting themselves.
 */
import { computed, inject, nextTick, watch } from 'vue';
import LockScreen from './LockScreen.vue';
import UpdateNotice from './UpdateNotice.vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';
import { MotionConfig } from 'motion-v';
import { ConfigProvider, LiveAnnouncer, Toaster } from '@magermoney/ui';
import { useDocumentTitle } from '@/shared/layout/document-title';
import { providePageBar } from '@/shared/layout/page-bar';
import { useScreenFocus } from '@/shared/layout/screen-focus';
import { revealApp, settleOpening } from '@/shared/layout/start-wait';
import { usePrivacy } from '@/shared/privacy';
import { useTheme } from '@/app/theme';
import AccountApp from '@/app/AccountApp.vue';
import { SHOWN_ACCOUNT_KEY } from '@/app/follow-session';
import { usePrivateLayer } from '@/app/private-layer';

/*
 * Asked for its effect, not its value: `useTheme` is what applies the stored
 * preference to the document, and the settings screen is the only place that
 * changes it. Dropping this call would leave a reloaded app in whatever theme
 * the CSS defaults to until someone opened Settings.
 */
useTheme();
const route = useRoute();
const { t } = useI18n();

const privacy = usePrivacy();
const shown = inject(SHOWN_ACCOUNT_KEY, null);
if (!shown) throw new Error('No shown account provided. Did startRouting run?');

const bare = computed(() => Boolean(route.meta.public));
/** Sign-in and the auth callback hold nothing of an account, and stay in reach. */
const closed = computed(() => !bare.value && privacy.closed.value);

/*
 * Mounted is not yet something to look at: the device may still be asked whether
 * there is a lock, and a screen whose module failed twice leaves no route. Until
 * then the page's own word about a slow start is what the person has.
 */
const something = computed(() =>
  closed.value
    ? privacy.enabled.value || privacy.failed.value
    : route.matched.length > 0 && (bare.value || shown.value !== null),
);
watch(something, (is) => void (is && revealApp()), { immediate: true, flush: 'post' });
/** The lock ends the opening itself, once its code is here. Any other screen has by the next tick asked for its own. */
watch(
  () => something.value && !closed.value,
  (open) => void (open && nextTick(settleOpening)),
  { immediate: true, flush: 'post' },
);

/*
 * Focus follows the person to each new screen, the bare ones included: here,
 * because this view outlives every screen and mounts after the first
 * navigation has settled, so a cold start is left to the browser.
 */
const { arrive } = useScreenFocus({ withheld: () => closed.value });

/** A check was needed since the screen closed, so the focus was on the lock screen. */
let asked = false;
watch(
  () => closed.value && privacy.locked.value && privacy.enabled.value,
  (locked) => {
    if (locked) asked = true;
    else if (!closed.value) asked = false;
  },
  { immediate: true },
);
const layer = usePrivateLayer(closed, () => asked, arrive);

/*
 * The bar's places are opened here, above both layouts, so the tab's title can
 * follow the name the screen gives the bar — sign-in too, which has no bar. The
 * shell renders these same places instead of opening its own.
 */
const bar = providePageBar();
/*
 * An account's name is the person's own text. Hidden, the tab is called by its
 * route, and with a PIN always: the browser keeps titles in its history, and the
 * menu of its Back button shows them over a closed screen.
 */
useDocumentTitle(
  () =>
    privacy.locked.value || privacy.enabled.value || privacy.hidden.value
      ? null
      : (bar.name.value ?? bar.title.value),
  closed,
);

/*
 * Under the bar, or under the notice where there is one: a refused write has to
 * be pressed. On a low window with large text the two do not fit, and then the
 * toast comes up over the notice until it is whole, with its button: it goes by
 * itself, the notice stays. How high it is only the toaster knows, and says it on
 * its own element, so the sum is made there and not in `:root`.
 */
const TOAST_TOP =
  'max(var(--toast-under-bar), min(var(--toast-under-notice), 100svh - var(--front-toast-height) - 1rem))';
</script>

<template>
  <MotionConfig reduced-motion="user">
    <ConfigProvider :teleport-to="layer">
      <main
        v-if="bare"
        class="mx-auto min-h-dvh w-full max-w-3xl bg-background px-4 text-foreground md:px-6"
      >
        <UpdateNotice />
        <RouterView />
      </main>
      <KeepAlive v-else-if="shown" :key="shown">
        <AccountApp v-if="!closed" />
      </KeepAlive>
      <LockScreen v-if="closed" />
      <!-- What is on its way, said once: it outlives every button, sheet and screen that waits. -->
      <LiveAnnouncer />
      <!--
        Toasts come down from the top, clear of the header: the bottom of a phone
        belongs to the navigation pill and the thumb, and a message that lands
        there covers the way out of the screen it is complaining about. Clear of
        the notice over the screen too, as far as there is room (`TOAST_TOP`).
        Mounted at all times, or a message raised behind the lock would be lost.
      -->
      <Teleport :to="layer">
        <Toaster
          position="top-center"
          :container-aria-label="t('a11y.notifications')"
          :offset="{ top: TOAST_TOP }"
          :mobile-offset="{ top: TOAST_TOP }"
        />
      </Teleport>
    </ConfigProvider>
  </MotionConfig>
</template>

<style>
/*
 * Over an open sheet the notice and the bar are out of reach, and a toast as low
 * as that would lie on what the sheet is about. It goes to the edge of the
 * window, and the sheet stands under it (`useSheetRoom`).
 */
:root {
  --toast-under-bar: calc(env(safe-area-inset-top) + 4.25rem);
  --toast-under-notice: calc(var(--notice-edge, 0px) + 0.5rem);
}
:root:has([role='dialog'][data-state='open']) {
  --toast-under-bar: calc(env(safe-area-inset-top) + 0.5rem);
  --toast-under-notice: 0px;
}
</style>
