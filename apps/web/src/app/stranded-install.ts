const LOCK = 'magermoney:stranded-install';

/** The first install, while there is no version that could open the app. */
async function firstInstall() {
  const registration = await navigator.serviceWorker?.getRegistration();
  const worker = registration?.installing;
  if (!worker || registration.waiting || registration.active) return;
  return { registration, worker };
}

/**
 * Before registering the worker, drop an install that a previous launch left
 * at its first step (ADR 0021). WebKit can lose the `install` event when the
 * registering page is left at the wrong moment. Registering again then answers
 * with the same dead worker, so without this the app would have no offline
 * start until the whole browser restarts.
 *
 * Time says nothing about a live install: a file may be slow, the thread busy,
 * the phone locked. So the browser is asked instead. It does the jobs of one
 * scope strictly in turn, and `update` waits for as long as an install lives.
 * An answer that finds the same worker still installing means that the browser
 * has given the install up. Anything less clear is left for the next launch.
 *
 * Waiting costs nothing: `register` would stand in the same queue.
 */
export async function clearStrandedInstall(): Promise<void> {
  try {
    if (!(await firstInstall())) return;
    // One window at a time, or a late one could drop the install that the
    // first has just started again.
    await navigator.locks.request(LOCK, { ifAvailable: true }, async (lock) => {
      const before = lock && (await firstInstall());
      if (!before) return;
      // Refused without a connection. Starting again would fail as well.
      await before.registration.update();
      const after = await firstInstall();
      if (after?.worker === before.worker) await after.registration.unregister();
    });
  } catch {
    /* Workers or locks may be refused. Registering reports its own errors. */
  }
}
