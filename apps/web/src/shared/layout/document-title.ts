/**
 * The tab's title: the screen's name, then the app's — "Счета — Magermoney".
 *
 * The tab strip, the history and a bookmark call the page by its title, and
 * one title for every screen names none of them. The screen's name is the one
 * it gives the bar (`usePageTitle`), so the tab and the bar never disagree. A
 * screen that gives the bar nothing — a tab's own screen, the sheet a link
 * opens, sign-in, a screen whose name is still loading — is named by its route
 * instead: `meta.title`, a message key. A screen nobody named gets the app's
 * name: a vague title, never an empty one.
 *
 * Nothing here speaks. A screen reader learns the new screen's name when focus
 * lands on its heading (`screen-focus.ts`), and the title is in place by then;
 * announcing the title as well would say the name twice.
 *
 * Called once, from the composition root: one writer, or the tab says whatever
 * the last of several wrote.
 */
import { toValue, watchEffect, type MaybeRefOrGetter } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, type RouteLocationNormalizedLoaded } from 'vue-router';

declare module 'vue-router' {
  interface RouteMeta {
    /** The message key of the screen's name, for the tab when the screen itself says nothing more precise. */
    title?: string;
    /** The screen takes the header's full width: always, or while the address says so. */
    wide?: boolean | ((route: RouteLocationNormalizedLoaded) => boolean);
  }
}

/** Keeps `document.title` on the screen the person is on, in the language they read. */
export function useDocumentTitle(claimed: MaybeRefOrGetter<string | null>): void {
  const route = useRoute();
  const { t } = useI18n();

  watchEffect(() => {
    const key = route.meta.title;
    const screen = toValue(claimed) ?? (key ? t(key) : null);
    const app = t('app.name');
    document.title = screen ? t('app.tabTitle', { screen, app }) : app;
  });
}
