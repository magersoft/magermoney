/* eslint-disable vue/one-component-per-file -- the loading and error views are two render
   functions of three lines each; giving them SFCs of their own would scatter one idea over
   three files. */
import {
  defineAsyncComponent,
  defineComponent,
  h,
  type AsyncComponentLoader,
  type Component,
} from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';
import { RouteError, RouteLoading } from '@magermoney/ui';
import { endOpening, useLate } from './start-wait';

/**
 * A routed screen is a chunk of its own, and after a deploy the chunk a running
 * tab asks for no longer exists. Without a fallback the content area just stays
 * blank. Every module barrel wraps its pages in `routeComponent`, so a missing
 * chunk becomes a sentence and a Reload button, and a slow one becomes a
 * skeleton instead of nothing. One that is too slow may never come: its answer
 * was lost, and importing it again waits for the same one. The skeleton turns
 * into words and the same button, and the screen still opens if it does come.
 */

/**
 * The two ways out of a chunk that did not arrive, behind one object so a test
 * can replace them: `window.location` cannot be spied on in every DOM.
 */
export const pageReloader = {
  /** Fetch this same address again — the screen's own Reload button. */
  reload(): void {
    window.location.reload();
  },
  /** Leave the running app and load the target from the new `index.html`. */
  assign(url: string): void {
    window.location.assign(url);
  },
};

const LoadingView = defineComponent({
  name: 'RouteLoadingView',
  setup() {
    const { t } = useI18n();
    const late = useLate();
    return () =>
      late.value
        ? h(RouteError, {
            title: t('route.slow'),
            actionLabel: t('route.reload'),
            onRetry: () => pageReloader.reload(),
          })
        : h(RouteLoading, { label: t('route.loading') });
  },
});

const ErrorView = defineComponent({
  name: 'RouteErrorView',
  setup() {
    const { t } = useI18n();
    return () =>
      h(RouteError, {
        title: t('route.failed'),
        actionLabel: t('route.reload'),
        onRetry: () => pageReloader.reload(),
      });
  },
});

/** 200ms before the skeleton: a chunk already in the HTTP cache must not flash one. */
export const LOADING_DELAY_MS = 200;

export function routeComponent(loader: AsyncComponentLoader): Component {
  return defineAsyncComponent({
    loader: () => loader().finally(endOpening),
    loadingComponent: LoadingView,
    errorComponent: ErrorView,
    delay: LOADING_DELAY_MS,
  });
}

/**
 * A routed form: `routeComponent`, and a new one at every address. `/…/new` and
 * `/…/:id/edit` are one component, which the router would keep between them:
 * what was typed for one record would stand in the form of another, together
 * with why it was refused and whether it has been saved. A form remembers too
 * much in too many places to be told to forget it all.
 */
export function routeForm(loader: AsyncComponentLoader): Component {
  const Form = routeComponent(loader);
  return defineComponent({
    name: 'RouteForm',
    setup() {
      const route = useRoute();
      return () => h(Form, { key: route.path });
    },
  });
}

const CHUNK_ERRORS = [
  'Failed to fetch dynamically imported module', // Chromium
  'error loading dynamically imported module', // Firefox
  'Importing a module script failed', // Safari
];

/**
 * A module barrel is itself loaded lazily by the router, and that import fails
 * before any `routeComponent` exists to catch it. The router's `onError` uses
 * this to tell "the file is gone" from a real bug.
 */
export function isChunkLoadError(error: unknown): boolean {
  return error instanceof Error && CHUNK_ERRORS.some((m) => error.message.includes(m));
}
