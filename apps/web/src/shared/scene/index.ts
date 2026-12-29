/**
 * What every lit scene of the app shares: whether to draw one at all and when
 * to start. The springs and the colours are beside it, for the scenes alone:
 * this file is in the entry chunk with the screens that hold a scene.
 */
/** Whether it is worth fetching the scene at all, asked before a byte of it is. */
export function canDrawScene(): boolean {
  if (typeof WebGL2RenderingContext === 'undefined') return false;
  const connection = (navigator as { connection?: { saveData?: boolean } }).connection;
  return connection?.saveData !== true;
}

/**
 * Once the page has painted and gone quiet: the amounts come first. `within` is
 * how long a busy page may put it off, ms. Gives the way to call it off.
 */
export function whenIdle(run: () => void, within = 1500): () => void {
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(run, { timeout: within });
    return () => cancelIdleCallback(id);
  }
  const id = setTimeout(run, Math.min(200, within));
  return () => clearTimeout(id);
}
