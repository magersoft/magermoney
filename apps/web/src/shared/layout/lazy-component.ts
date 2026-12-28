import {
  getCurrentScope,
  markRaw,
  onScopeDispose,
  ref,
  shallowRef,
  type Component,
  type Ref,
} from 'vue';
import { caught } from '../errors/caught';
import { WAIT_LIMIT_MS } from './start-wait';
import { isChunkLoadError, LOADING_DELAY_MS } from './route-fallback';

/**
 * A component fetched on first use, with the fetch out in the open.
 *
 * `routeComponent` is enough for a screen, where the fallback stands where the
 * screen would have stood. A sheet is different: its fallback has to be a sheet
 * too — open when the sheet is open, closable the way the sheet is — and
 * `defineAsyncComponent` hands its error view nothing but the error. So the
 * caller gets the state and draws the fallback itself.
 */
export type LazyState = 'idle' | 'loading' | 'late' | 'failed' | 'ready';

export interface LazyComponent<T = Component> {
  /** The component, once it has arrived. */
  readonly component: Readonly<Ref<T | undefined>>;
  readonly state: Readonly<Ref<LazyState>>;
  /** True once a fetch has taken longer than the delay, until it settles. */
  readonly slow: Readonly<Ref<boolean>>;
  /**
   * Fetch it, unless it is here or on its way. After a failure this fetches
   * again: asking is what a person does by opening the sheet a second time.
   */
  load(): void;
}

export function useLazyComponent<T extends object = Component>(
  loader: () => Promise<T>,
  { delay = LOADING_DELAY_MS }: { delay?: number } = {},
): LazyComponent<T> {
  const component = shallowRef<T>();
  const state = ref<LazyState>('idle');
  const slow = ref(false);
  let timer: ReturnType<typeof setTimeout> | undefined;

  let deadline: ReturnType<typeof setTimeout> | undefined;
  let request = 0;
  function settle() {
    clearTimeout(deadline);
    clearTimeout(timer);
    timer = undefined;
    slow.value = false;
  }
  if (getCurrentScope()) onScopeDispose(settle);

  function load() {
    if (state.value === 'loading' || state.value === 'ready') return;
    // A silent import may still complete. Only a deliberate retry supersedes it.
    settle();
    const mine = ++request;
    state.value = 'loading';
    deadline = setTimeout(() => (state.value = 'late'), WAIT_LIMIT_MS);
    timer = setTimeout(() => (slow.value = true), delay);
    loader().then(
      (loaded) => {
        if (mine !== request) return;
        settle();
        component.value = markRaw(loaded);
        state.value = 'ready';
      },
      (error: unknown) => {
        if (mine !== request) return;
        settle();
        state.value = 'failed';
        caught(error);
        // A chunk a deploy took away is expected, and the fallback says so. Anything
        // else is a bug in the module, and a sentence about updates must not hide it.
        if (!isChunkLoadError(error)) console.error(error);
      },
    );
  }

  return { component, state, slow, load };
}

/** The address a browser names in its "failed to fetch dynamically imported module" message, if it names one. */
function failedChunkUrl(error: unknown): string | undefined {
  if (!isChunkLoadError(error)) return undefined;
  return (error as Error).message.match(/https?:\/\/\S+/)?.[0];
}

/**
 * An `import()` that can be asked again. A browser keeps a module that failed
 * to load in its module map, so a second `import()` of the same address
 * rejects at once without touching the network — "try again" would try
 * nothing. After a failure that names its address (Chromium and Firefox do,
 * Safari does not), the retry asks for that address with a fresh `t` query:
 * a new entry in the module map, a real request, and on a static host the same
 * file. A silent request and a WebKit failure name no address. For the sheets
 * the build records it in the page too, so both can be retried on reopening.
 *
 * The address gives the file, not the module: a chunk that several parts import
 * from exports its modules under short names of the build's own. `name` is an
 * export of the module asked for, and tells which of them it is.
 *
 * `byUrl` is the address import itself, a parameter only so a test can watch it.
 */
export function retryingImport<M extends object>(
  importer: () => Promise<M>,
  name: keyof M,
  byUrl: (url: string) => Promise<unknown> = (url) => import(/* @vite-ignore */ url),
): () => Promise<M> {
  let asked = false;
  let failed: string | undefined;
  let gone: unknown;
  let retries = 0;
  return async () => {
    const asset =
      asked &&
      document.head.querySelector<HTMLMetaElement>(`meta[name="sheet-${String(name)}"]`)?.content;
    asked = true;
    if (asset && /^\/assets\/[\w.-]+\.js$/.test(asset))
      failed = new URL(asset, location.origin).href;
    if (failed) {
      // The clock keeps it apart from a response cached in an earlier visit, the count from a retry in the same millisecond.
      retries += 1;
      const url = new URL(failed);
      url.searchParams.set('t', `${Date.now()}-${retries}`);
      const file = (await byUrl(url.href)) as object;
      for (const part of [file, ...Object.values(file)])
        if (part && typeof part === 'object' && name in part) return part as M;
      // A shared SFC may be its own chunk, outside the barrel (e.g. InflowSheet).
      for (const part of Object.values(file))
        if (part?.__name === name) return { [name]: part } as M;
      throw gone ?? new Error('Failed to fetch dynamically imported module');
    }
    try {
      return await importer();
    } catch (error) {
      gone = error;
      failed = failedChunkUrl(error);
      throw error;
    }
  };
}
