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
import { PENDING_AFTER, RouteError, RouteLoading } from '@magermoney/ui';
import { useReload } from './reload';
import { opens, useLate } from './start-wait';

/**
 * A routed screen is a chunk of its own, and after a deploy the chunk a running
 * tab asks for no longer exists. Without a fallback the content area just stays
 * blank. Every module barrel wraps its pages in `routeComponent`, so a missing
 * chunk becomes a sentence and a Reload button, and a slow one becomes a
 * skeleton instead of nothing. One that is too slow may never come: its answer
 * was lost, and importing it again waits for the same one. The skeleton turns
 * into words and the same button, and the screen still opens if it does come.
 * The button itself is `useReload`.
 */

const LoadingView = defineComponent({
  name: 'RouteLoadingView',
  setup() {
    const { t } = useI18n();
    const late = useLate();
    const { pending, silent, reload } = useReload();
    return () =>
      late.value
        ? h(RouteError, {
            title: t(silent.value ? 'route.silent' : 'route.slow'),
            actionLabel: t('route.reload'),
            pending: pending.value,
            pendingLabel: t('pending.updating'),
            onRetry: reload,
          })
        : h(RouteLoading, { label: t('route.loading') });
  },
});

const ErrorView = defineComponent({
  name: 'RouteErrorView',
  setup() {
    const { t } = useI18n();
    const { pending, silent, reload } = useReload();
    return () =>
      h(RouteError, {
        title: t(silent.value ? 'route.silent' : 'route.failed'),
        actionLabel: t('route.reload'),
        pending: pending.value,
        pendingLabel: t('pending.updating'),
        onRetry: reload,
      });
  },
});

/** The one rule of a wait: a chunk already in the HTTP cache must not flash a skeleton. */
export const LOADING_DELAY_MS = PENDING_AFTER;

export function routeComponent(loader: AsyncComponentLoader): Component {
  return defineAsyncComponent({
    loader: () => opens(loader()),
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
  'is not a valid JavaScript MIME type', // Safari when a missing file returns index.html
];

/**
 * A module barrel is itself loaded lazily by the router, and that import fails
 * before any `routeComponent` exists to catch it. The router's `onError` uses
 * this to tell "the file is gone" from a real bug.
 */
export function isChunkLoadError(error: unknown): boolean {
  return error instanceof Error && CHUNK_ERRORS.some((m) => error.message.includes(m));
}
