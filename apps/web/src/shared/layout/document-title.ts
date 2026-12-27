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
 * While the device lock is shut the tab carries the app's name alone: a screen's
 * own name can be an account's.
 *
 * Called once, from the composition root: one writer, or the tab says whatever
 * the last of several wrote.
 */
import { toValue, watchEffect, type MaybeRefOrGetter } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';

declare module 'vue-router' {
  interface RouteMeta {
    /** The message key of the screen's name, for the tab when the screen itself says nothing more precise. */
    title?: string;
    /** False where the pill has no «+»: there is nothing yet to write an operation down to. */
    quickAdd?: boolean;
  }
}

/** Keeps `document.title` on the screen the person is on, in the language they read. */
export function useDocumentTitle(
  claimed: MaybeRefOrGetter<string | null>,
  withheld: MaybeRefOrGetter<boolean> = false,
): void {
  const route = useRoute();
  const { t } = useI18n();

  watchEffect(() => {
    const key = route.meta.title;
    const screen = toValue(withheld) ? null : (toValue(claimed) ?? (key ? t(key) : null));
    const app = t('app.name');
    document.title = screen ? t('app.tabTitle', { screen, app }) : app;
  });
}
