import { onScopeDispose, readonly, ref } from 'vue';

/**
 * The ways out of a file that did not arrive, behind one object so a test can
 * replace them: `window.location` cannot be spied on in every DOM.
 */
export const pageReloader = {
  /**
   * This same address again, with what did not come asked for anew. The page
   * does it (`index.html`), because its own button must work without the app.
   * `false`: the server does not answer, and the page stays.
   */
  reload: (wanted?: () => boolean): Promise<boolean> => window.reloadApp(wanted),
  /** Leave the running app and load the target from the new `index.html`. */
  assign(url: string): void {
    window.location.assign(url);
  },
};

/** What a Reload button needs. A screen that came by itself meanwhile is not taken away. */
export function useReload() {
  const pending = ref(false);
  /** The last press found no server. */
  const silent = ref(false);
  let here = true;
  onScopeDispose(() => (here = false));

  async function reload() {
    pending.value = true;
    silent.value = false;
    silent.value = (await pageReloader.reload(() => here)) === false;
    pending.value = false;
  }
  return { pending: readonly(pending), silent: readonly(silent), reload };
}
