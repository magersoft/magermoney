/** How long an install may show no progress before it counts as stranded. */
const PATIENCE = 10_000;
/** A blocked queue never answers `unregister`. */
const ANSWER = 3_000;

const after = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Files saved by any precache. A broken earlier install may have left some. */
async function savedFiles(): Promise<number> {
  const names = (await caches.keys()).filter((name) => name.includes('-precache-'));
  const files = await Promise.all(names.map(async (name) => (await caches.open(name)).keys()));
  return files.reduce((sum, keys) => sum + keys.length, 0);
}

/**
 * Before registering the worker, drop an install that a previous launch left
 * at its first step (ADR 0021). WebKit can lose the `install` event when the
 * registering page is left at the wrong moment. Registering again then answers
 * with the same dead worker, so without this the app would have no offline
 * start until the whole browser restarts.
 *
 * Only a registration with no working version is dropped. One with an active
 * worker still opens offline, and dropping it would take that away.
 */
export async function clearStrandedInstall(): Promise<void> {
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    const worker = registration?.installing;
    if (!registration || !worker || registration.waiting || registration.active) return;

    const before = await savedFiles();
    await Promise.race([
      new Promise((resolve) => worker.addEventListener('statechange', resolve, { once: true })),
      after(PATIENCE),
    ]);
    if (worker.state !== 'installing' || (await savedFiles()) !== before) return;
    await Promise.race([registration.unregister(), after(ANSWER)]);
  } catch {
    /* Storage or workers may be refused. Registering reports its own errors. */
  }
}
