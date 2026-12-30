/** The device's Web Locks (`navigator.locks`), as far as the tabs use them. */
export interface DeviceLocks {
  request<T>(
    name: string,
    options: LockOptions,
    callback: (lock: Lock | null) => T | PromiseLike<T>,
  ): Promise<T>;
  query(): Promise<LockManagerSnapshot>;
}

/** Whether the person can see the tab, and word when that changes. */
export interface Visibility {
  isShown(): boolean;
  subscribe(listener: () => void): () => void;
}

/**
 * A word to the other tabs that the writes stored on the device may have
 * changed hands: carries nothing, since the store says what changed, and
 * never the writes themselves, which hold amounts.
 */
export interface TabSignals {
  post(): void;
  listen(listener: () => void): () => void;
}

/** Which tabs of the app are open on the device now, and which of them the person can see. */
export interface TabsAround {
  open: ReadonlySet<string>;
  shown: ReadonlySet<string>;
}

export interface QueueWatchdog {
  progress(): void;
  /** The last read shares a single interval with its open. */
  finalRead?: boolean;
  /** An open, read or abortable claim can be retried before the hard stop. */
  onStall?: () => void;
}

class QueueTimeoutError extends Error {
  override name = 'QueueTimeoutError';
}

/** Give events queued behind the timer one short window per step.
 * Only progress can grant another window. */
export async function withinQueueDeadline<T>(
  work: (watch: QueueWatchdog) => Promise<T>,
): Promise<T> {
  const limit = 5000;
  const retryAfter = 2000;
  let expire!: () => void;
  const deadline = new Promise<never>((_, reject) => {
    expire = () => reject(new QueueTimeoutError('Queue unavailable'));
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const arm = (ms: number, grace: boolean) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (grace) {
        arm(500, false);
        return;
      }
      if (watch.onStall) {
        // If abort is no longer possible, the claim may still report its
        // actual outcome during the rest of this interval.
        const stall = watch.onStall;
        delete watch.onStall;
        arm(limit - retryAfter, false);
        stall();
      } else expire();
    }, ms);
  };
  const watch: QueueWatchdog = {
    progress() {
      if (!stopped) arm(watch.onStall ? retryAfter : limit, true);
    },
  };
  watch.progress();
  try {
    return await Promise.race([work(watch), deadline]);
  } finally {
    stopped = true;
    clearTimeout(timer);
  }
}

/** Held for as long as a tab is open; the browser lets go of it when the tab goes, however it goes. */
const OPEN = 'magermoney:tab:';
/** Held for as long as the person can see the tab. */
const SHOWN = 'magermoney:shown:';

const idsOf = (names: readonly string[], prefix: string): Set<string> =>
  new Set(names.filter((n) => n.startsWith(prefix)).map((n) => n.slice(prefix.length)));

/**
 * This tab among the others open on the device (ADR 0018). Its id is new on
 * every load, so a reloaded tab is a new one and its earlier self counts as
 * closed.
 *
 * It holds a Web Lock while it is open and another while it is shown, so any
 * tab can tell from the device's locks which tabs are still there and which
 * the person is looking at. It never takes another tab's lock from it: a lock
 * asked for by another tab's name is granted only once that tab is gone.
 */
export class ThisTab {
  readonly id = crypto.randomUUID();
  #closed = false;
  #leave: () => void;
  #hide: (() => void) | undefined;
  #stopFollowing: () => void;
  /** The tabs whose closing this one waits for. */
  #watching = new Set<string>();
  /** The tabs this one saw close: a tab's id is its load's, so once closed it stays closed. */
  #gone = new Set<string>();

  constructor(
    readonly locks: DeviceLocks,
    readonly visibility: Visibility,
    readonly signals: TabSignals,
  ) {
    this.#leave = this.#hold(OPEN + this.id);
    this.#stopFollowing = visibility.subscribe(() => this.#followVisibility());
    this.#followVisibility();
  }

  /** Holds the lock until the returned function is called, or the tab closes. */
  #hold(name: string): () => void {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.locks.request(name, {}, () => held).catch(() => undefined);
    return release;
  }

  #followVisibility(): void {
    if (this.#closed) return;
    const shown = this.visibility.isShown();
    if (shown === (this.#hide !== undefined)) return;
    if (shown) this.#hide = this.#hold(SHOWN + this.id);
    else {
      this.#hide?.();
      this.#hide = undefined;
    }
    // Shown, it sends its own; hidden, the tab in view may take what nobody waits for.
    this.signals.post();
  }

  /** The tabs open now, and the ones the person can see, as the device's locks tell it. */
  async around(): Promise<TabsAround> {
    const { held = [] } = await this.locks.query();
    const names = held.map(({ name }) => name ?? '');
    return { open: idsOf(names, OPEN), shown: idsOf(names, SHOWN) };
  }

  /** A released tab lock proves that this particular load has ended. */
  hasClosed(id: string): boolean {
    return this.#gone.has(id);
  }

  /**
   * Calls `then` once the tab `id` has closed, however it closed: at once for
   * a tab already gone. Asked twice for one tab, waits once, and once it has
   * told of a tab's closing it never tells again.
   */
  whenClosed(id: string, then: () => void): void {
    if (id === this.id || this.#watching.has(id) || this.#gone.has(id) || this.#closed) return;
    this.#watching.add(id);
    // Granted only when the tab lets go of it, and handed straight back.
    this.locks
      .request(OPEN + id, {}, () => {
        this.#watching.delete(id);
        this.#gone.add(id);
        if (!this.#closed) then();
      })
      .catch(() => this.#watching.delete(id));
  }

  /** Lets go of everything this tab holds. The browser does the same when the tab goes. */
  close(): void {
    this.#closed = true;
    this.#stopFollowing();
    this.#hide?.();
    this.#hide = undefined;
    this.#leave();
  }
}

/** Some profiles expose BroadcastChannel but deny opening it or sending on it. */
export function openChannel(name: string): BroadcastChannel | undefined {
  try {
    return typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel(name);
  } catch {
    return undefined;
  }
}

export function notifyPeers(channel: BroadcastChannel | undefined, signal: unknown) {
  try {
    channel?.postMessage(signal);
  } catch {
    // The device record still stands. Peers can catch up on resume.
  }
}

/** The channel the tabs of the app give each other word on. */
const CHANNEL = 'magermoney:queue';

/**
 * This tab, where the browser lets the tabs know of each other: Web Locks
 * (Chrome 69, Firefox 96, Safari 15.4) and a BroadcastChannel. Elsewhere
 * `undefined`, and the tabs go on as before (ADR 0016).
 */
export function thisTabInBrowser(): ThisTab | undefined {
  // Typed as always there; not in an insecure context, nor in an older browser.
  const locks = (typeof navigator === 'undefined' ? undefined : navigator.locks) as
    LockManager | null | undefined;
  if (!locks) return undefined;
  const channel = openChannel(CHANNEL);
  if (!channel) return undefined;
  return new ThisTab(
    locks,
    {
      isShown: () => document.visibilityState === 'visible',
      subscribe(listener) {
        document.addEventListener('visibilitychange', listener);
        return () => document.removeEventListener('visibilitychange', listener);
      },
    },
    {
      post: () => notifyPeers(channel, null),
      listen(listener) {
        const heard = () => listener();
        channel.addEventListener('message', heard);
        return () => channel.removeEventListener('message', heard);
      },
    },
  );
}
