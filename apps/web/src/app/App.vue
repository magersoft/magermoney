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
 * `MotionConfig` is here because `reduced-motion="user"` has to be set once for
 * the whole tree. It stills only motion-v's shorthands (`x`, `y`, `scale`) and
 * layout animation; the presets in `@magermoney/ui` animate a `transform`
 * string it lets through, so they answer the setting themselves.
 */
import { computed, inject } from 'vue';
import StorageError from './StorageError.vue';
import UpdateNotice from './UpdateNotice.vue';
import { useRoute } from 'vue-router';
import { MotionConfig } from 'motion-v';
import { Toaster } from '@magermoney/ui';
import { useDocumentTitle } from '@/shared/layout/document-title';
import { providePageBar } from '@/shared/layout/page-bar';
import { useScreenFocus } from '@/shared/layout/screen-focus';
import { usePrivacy } from '@/shared/privacy';
import { useTheme } from '@/app/theme';
import AccountApp from '@/app/AccountApp.vue';
import { SHOWN_ACCOUNT_KEY } from '@/app/follow-session';

/*
 * Asked for its effect, not its value: `useTheme` is what applies the stored
 * preference to the document, and the settings screen is the only place that
 * changes it. Dropping this call would leave a reloaded app in whatever theme
 * the CSS defaults to until someone opened Settings.
 */
useTheme();
const route = useRoute();

const privacy = usePrivacy();
const shown = inject(SHOWN_ACCOUNT_KEY, null);
if (!shown) throw new Error('No shown account provided. Did startRouting run?');

/*
 * Focus follows the person to each new screen, the bare ones included: here,
 * because this view outlives every screen and mounts after the first
 * navigation has settled, so a cold start is left to the browser.
 */
useScreenFocus();

/*
 * The bar's places are opened here, above both layouts, so the tab's title can
 * follow the name the screen gives the bar — sign-in too, which has no bar. The
 * shell renders these same places instead of opening its own.
 */
const bar = providePageBar();
/* An account's name is the person's own text. Hidden, the tab is called by its route. */
useDocumentTitle(() =>
  privacy.locked.value || privacy.hidden.value ? null : (bar.name.value ?? bar.title.value),
);

const bare = computed(() => Boolean(route.meta.public));
</script>

<template>
  <MotionConfig reduced-motion="user">
    <main
      v-if="bare"
      class="mx-auto min-h-dvh w-full max-w-3xl bg-background px-4 text-foreground md:px-6"
    >
      <UpdateNotice />
      <RouterView />
    </main>
    <StorageError
      v-else-if="privacy.locked.value && privacy.failed.value"
      :retry-privacy="privacy.resume"
    />
    <AccountApp v-else-if="shown" :key="shown" />
    <!--
      Toasts come down from the top, clear of the header: the bottom of a phone
      belongs to the navigation pill and the thumb, and a message that lands
      there covers the way out of the screen it is complaining about.
    -->
    <Toaster
      position="top-center"
      :offset="{ top: 'calc(env(safe-area-inset-top) + 4.25rem)' }"
      :mobile-offset="{ top: 'calc(env(safe-area-inset-top) + 4.25rem)' }"
    />
  </MotionConfig>
</template>
