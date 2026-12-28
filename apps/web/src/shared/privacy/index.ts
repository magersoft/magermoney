import { computed, inject, ref, shallowRef, type InjectionKey } from 'vue';
import {
  answeredBy,
  hiding,
  InvalidPrivacyRecord,
  lastHide,
  recordOf,
  showing,
  type PrivacyRecord,
  type PrivacyStorage,
} from './storage';

export { pinIterations, type PinVerifier, type Passkey } from './binding';
export { lockRevision, resetBinding } from './reset';
export { privacyStorage, recordOf, type PrivacyStorage, type PrivacyRecord } from './storage';

export class StaleCredential extends Error {}

export interface PrivacySession {
  owner: string;
  sessionId: string | null;
}
export type PrivacySignal =
  /** Said twice, at once and when the device has kept it. `id` tells that it is one hide. */
  | { owner: string; kind: 'hide'; id?: string; generation?: number }
  | { owner: string; kind: 'lock'; revision?: number };

export const IDLE = 300_000;
const AWAY = 60_000;
/** How often an open window compares clocks: a timer stands still while the computer sleeps. */
const LOOK = 2000;
/** How long one read may take, and how long a device that failed one is left alone. */
const READ = 4000;
const AGAIN = 5000;
export const interactions = ['keydown', 'pointerdown', 'wheel', 'touchstart'];

// A device may sleep through monotonic time. Wall time alone can move backwards.
const now = () => ({ wall: Date.now(), monotonic: performance.now() });
function elapsed(start: ReturnType<typeof now>) {
  const wall = Date.now() - start.wall;
  return wall < 0 ? Infinity : Math.max(wall, performance.now() - start.monotonic);
}
/** For a proof of the person: whether it is still younger than the idle limit. */
export function shortLived() {
  const start = now();
  return () => elapsed(start) < IDLE;
}

/** One instance per tab. The credential module owns verification, never the grant. */
export function createPrivacy(
  storage: PrivacyStorage,
  send: (signal: PrivacySignal) => void,
  readSession: (stillCurrent: () => boolean) => Promise<PrivacySession | null>,
) {
  let session: PrivacySession | null = null;
  const row = shallowRef<PrivacyRecord>();
  const checking = ref(true);
  const failed = ref(false);
  const granted = ref(false);
  const away = ref(false);
  const locked = computed(() => !row.value || (row.value.binding !== null && !granted.value));
  const covered = computed(() => checking.value || away.value || locked.value);
  const hidden = ref<boolean>();
  const temporary = ref(false);
  /** What the person chose, whatever the lock and the background do meanwhile. */
  const chosen = computed(() => hidden.value !== false && !temporary.value);
  const unread = ref(true);
  /** Out of sight since it was last read. With a PIN such a tab shows nothing. */
  const unseen = computed(() => away.value || unread.value);
  /**
   * Nothing of the account may be in the document. A device known to have no
   * lock stays open while it is read again: there is nothing to verify. So does a
   * window that stayed on screen: whoever looks at it has been looking all along,
   * and closing it on focus would eat the press that brought the person back. The
   * idle limit is checked before the read, and the read closes it if it must.
   */
  const closed = computed(() => locked.value || (row.value?.binding !== null && unseen.value));
  /*
   * Without a PIN only a choice to hide hides: the session, the network and a
   * failed check have no say, and a form keeps its fields while its tab is away.
   * A PIN, or amounts shown for a while, cover the tab until it is read again.
   * A window that stayed on screen is checked on every focus and changes nothing.
   */
  const masked = computed(
    () =>
      locked.value ||
      chosen.value ||
      (unseen.value && (row.value?.binding !== null || hidden.value !== false)),
  );
  /** The last hide this tab knows of. It outlives a failed read, so none is missed after one. */
  let seen: number | undefined;
  /** Hides acted on when they were first told of, before the device kept them. */
  const heard = new Set<string>();
  /** Names this tab's hides. Not `randomUUID`, which a plain address lacks: hiding cannot fail. */
  const name = `${Date.now()}-${Math.random()}`;
  let hides = 0;
  /** How many times this tab has hidden for any reason. A show pressed before the last does not stand. */
  let hidings = 0;
  /** Changes with the owner: what was started for one account never lands in another. */
  let account = 0;
  let saves = 0;
  const writing = ref(0);
  let saving: Promise<void> = Promise.resolve();
  let check = 0;
  let maskAction = 0;
  let verification = new AbortController();
  /** The lock has changed, and this tab still holds the one before: a check waits for the new one. */
  let outdated = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let again: ReturnType<typeof setTimeout> | undefined;
  /** Since when an open tab has waited for a read. Focus asks anew and buys it no more time. */
  let waiting = now();
  let lastInput = now();
  let hiddenSince = now();

  function cancel() {
    const previous = verification;
    verification = new AbortController();
    previous.abort();
  }

  /** Without a PIN there is no grant to take back, and what is shown stays the person's choice. */
  function revoke(bound = row.value?.binding !== null) {
    cancel();
    clearTimeout(timer);
    granted.value = false;
    if (!bound) return;
    maskAction++;
    temporary.value = false;
  }

  // Check before accepting input too: a suspended tab can miss the timeout. A window
  // on screen looks at the clock in short steps, as waking brings it no event at all.
  function checkDeadline() {
    clearTimeout(timer);
    if (!granted.value) return;
    const remaining = Math.min(
      IDLE - elapsed(lastInput),
      away.value ? AWAY - elapsed(hiddenSince) : Infinity,
    );
    if (remaining <= 0) revoke();
    else timer = setTimeout(checkDeadline, away.value ? remaining : Math.min(remaining, LOOK));
  }

  function interact(event: Pick<Event, 'type' | 'isTrusted'>) {
    if (!granted.value || covered.value || !event.isTrusted || !interactions.includes(event.type))
      return;
    if (elapsed(lastInput) >= IDLE) return revoke();
    lastInput = now();
    checkDeadline();
  }

  function background() {
    if (away.value) return;
    away.value = true;
    clearTimeout(again);
    cancel();
    hiddenSince = now();
    checkDeadline();
  }

  function hide() {
    maskAction++;
    hidings++;
    hidden.value = true;
    temporary.value = false;
  }

  /** A message can only withdraw access. Read the actual binding back from the device. */
  function receive(signal: PrivacySignal) {
    if (signal.owner !== session?.owner) return;
    if (signal.kind === 'lock') {
      // A failed manual lock still asks live peers to close. There is
      // no committed revision to re-read or deduplicate in that case.
      if (signal.revision === undefined) return revoke();
      if (row.value && signal.revision <= row.value.revision) return;
      relock();
      void restore('resume');
    } else if (signal.generation === undefined) {
      if (signal.id !== undefined) heard.add(signal.id);
      hide();
    } else if (catchUp(signal.generation, signal.id) && row.value) {
      // Kept late: a show saved here has already answered it, and the device says so too.
      const answered = answeredBy(row.value).includes(signal.id ?? '');
      const hidden = answered ? row.value.hidden : true;
      row.value = { ...row.value, hidden, hideGeneration: signal.generation };
    }
  }

  /** The lock changed elsewhere. That this device had no PIN is no longer known. */
  function relock() {
    if (row.value?.binding === null) row.value = undefined;
    outdated = true;
    revoke();
  }

  /**
   * Hides for whatever was kept since this tab last knew, and says whether there
   * was anything. The one hide it has already acted on is not repeated: what the
   * person has shown since came after it. More than one new hide, or one without
   * a known name, hides again. Once too often is better than once too few.
   */
  function catchUp(generation: number, id: string | undefined) {
    if (seen === undefined || generation <= seen) return false;
    const known = id !== undefined && heard.delete(id) && generation === seen + 1;
    seen = generation;
    if (!known) hide();
    return true;
  }

  function unavailable(transientWake = false) {
    failed.value = true;
    // A transient read failure must not unmount an open form on a device
    // we already know has no lock. A new binding invalidates that knowledge.
    // Closing needs no hide(): that is the person's choice, and it would stick.
    if (transientWake && row.value?.binding === null) checking.value = false;
    else row.value = undefined;
    revoke();
  }

  /**
   * A device that did not answer is asked again by the clock. A window nobody leaves
   * gets no other event, and may be showing amounts over a lock set in another tab.
   */
  function askAgain() {
    if (failed.value && !away.value) again = setTimeout(() => void restore('resume'), AGAIN);
  }

  /** The record as it is after any save of this tab, never as it was before one. */
  async function read(owner: string) {
    let raw: unknown;
    let at: number;
    do {
      await saving;
      at = saves;
      raw = await storage.get(owner);
    } while (at !== saves);
    return raw;
  }

  // Focus can arrive just before a tap or while a system prompt is closing.
  // Keep the cover up, but let the gesture start verification synchronously.
  let pending = Promise.resolve();
  function restore(reason: 'session' | 'resume' | 'verification') {
    const current = ++check;
    const reading = readPrivacy(reason, current);
    if (current === check) pending = reading;
    return reading;
  }

  async function readPrivacy(reason: 'session' | 'resume' | 'verification', current: number) {
    const expected = session;
    clearTimeout(again);
    if (closed.value || !checking.value) waiting = now();
    checking.value = true;
    if (!expected) return;
    // A blocked provider or IndexedDB open must eventually offer retry.
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const stalled = new Promise<never>((_, reject) => {
      timeout = setTimeout(
        () => reject(new Error('Privacy read timed out')),
        READ - elapsed(waiting),
      );
    });
    // What an open tab missed while it slept does not wait for the session. This
    // read only closes: opening again is for the full check below.
    if (reason === 'resume' && !locked.value)
      read(expected.owner)
        .then((raw) => {
          if (current !== check || !row.value) return;
          const next = recordOf(expected.owner, raw, row.value);
          catchUp(next.hideGeneration, lastHide(next));
          // Within one revision recordOf accepts no other binding.
          if (next.revision !== row.value.revision) relock();
        })
        .catch(() => {}); // The read below reports it.
    try {
      if (reason !== 'session') {
        const actual = await Promise.race([readSession(() => current === check), stalled]);
        if (current !== check) return;
        if (!actual) {
          unavailable(reason === 'resume');
          return askAgain();
        }
        if (actual.owner !== expected.owner) return unavailable();
        // Without a provider id only a fresh check in this tab can open
        // the screen. No existing grant survives the next wake.
        if (
          actual.sessionId !== expected.sessionId ||
          (!actual.sessionId && reason !== 'verification')
        ) {
          revoke();
          session = actual;
        }
      }
      const next = recordOf(
        expected.owner,
        await Promise.race([read(expected.owner), stalled]),
        row.value,
      );
      if (current !== check) return;
      // A change already heard of has revoked everything. What was asked since waits for this row.
      if (row.value && next.revision !== row.value.revision && !outdated) revoke(true);
      outdated = false;
      if (!catchUp(next.hideGeneration, lastHide(next))) hidden.value ??= next.hidden;
      seen = next.hideGeneration;
      row.value = next;
      checkDeadline();
      checking.value = false;
      unread.value = false;
      failed.value = false;
    } catch (error) {
      if (current === check) {
        check++; // A late provider read must not follow its old session.
        unavailable(
          reason === 'resume' && session === expected && !(error instanceof InvalidPrivacyRecord),
        );
        if (!(error instanceof InvalidPrivacyRecord)) askAgain();
      }
    } finally {
      clearTimeout(timeout);
    }
  }

  function setSession(next: PrivacySession | null) {
    if (next?.sessionId && next.owner === session?.owner && next.sessionId === session.sessionId)
      return Promise.resolve();
    checking.value = true;
    unread.value = true;
    revoke();
    if (!next || next.owner !== session?.owner) {
      account++;
      maskAction++;
      hidden.value = undefined;
      temporary.value = false;
      seen = undefined;
      heard.clear();
      row.value = undefined;
    }
    session = next;
    failed.value = false;
    return restore('session');
  }

  function resume() {
    checkDeadline();
    if (away.value) unread.value = true;
    away.value = false;
    return restore('resume');
  }

  /** Credential writes must survive neither cancellation nor a missed session change. */
  function credentialTarget() {
    if (!session || !row.value || away.value) return;
    const attempt = verification;
    const started = now();
    const { owner, revision } = row.value;
    const current = () => attempt === verification && !away.value;
    async function recheck() {
      // To avoid freezing the tab, keep pending unsettled during checks and revoke the attempt on failure.
      while (current() && checking.value) await pending;
      if (!current()) return false;
      await restore('verification');
      while (current() && checking.value) await pending;
      return current();
    }

    async function update(store: PrivacyStorage, change: (raw: unknown) => unknown) {
      // IndexedDB cannot wait inside the callback. If focus arrived after
      // opening the transaction, leave it untouched and retry after the read.
      const retry = Symbol();
      while (current()) {
        if (checking.value) {
          await pending;
          continue;
        }
        try {
          return await store.update(owner, (raw) => {
            if (!current()) throw new StaleCredential();
            if (checking.value) throw retry;
            return change(raw);
          });
        } catch (error) {
          if (error !== retry) throw error;
        }
      }
      throw new StaleCredential();
    }
    // A direct settings check can discover damage while this tab is open.
    // A late read from a previous session must not close the new one.
    function record(raw: unknown) {
      if (!current()) return;
      try {
        const saved = recordOf(owner, raw, row.value);
        return saved.revision === revision ? saved : undefined;
      } catch (error) {
        unavailable();
        throw error;
      }
    }
    const passkey = row.value.binding?.passkey;
    const fresh = () => current() && elapsed(started) < IDLE;
    return {
      owner,
      revision,
      current,
      fresh,
      recheck,
      record,
      update,
      signal: attempt.signal,
      passkey: passkey && structuredClone(passkey),
    };
  }

  async function unlock(verify: (owner: string, revision: number) => Promise<boolean>) {
    if (!session || !row.value?.binding || away.value) return false;
    cancel();
    const attempt = verification;
    const young = shortLived();
    while (attempt === verification && outdated && checking.value) await pending;
    if (attempt !== verification || outdated || !row.value?.binding || !young()) return false;
    if (!(await verify(session.owner, row.value.revision)) || attempt !== verification)
      return false;
    // Even a frozen peer may have changed the binding while the prompt was open.
    while (attempt === verification && checking.value) await pending;
    if (attempt !== verification) return false;
    await restore('verification');
    while (attempt === verification && checking.value) await pending;
    // A device can stop answering at any step, and nobody may be here by the time it does.
    if (attempt !== verification || away.value || !young()) return false;
    lastInput = now();
    granted.value = true;
    checkDeadline();
    return true;
  }

  /** Called after the credential module commits a new binding or removes one. */
  async function bindingChanged(owner: string, revision: number) {
    send({ owner, kind: 'lock', revision });
    if (owner !== session?.owner) return;
    relock();
    await restore('resume');
  }

  /** After `resetBinding`. A damaged row may have lost the revision that peers still
   * know, so the first signal closes them whatever number they hold. */
  async function bindingReset(owner: string, revision: number) {
    send({ owner, kind: 'lock' });
    await bindingChanged(owner, revision);
  }

  async function lockNow() {
    if (!session || !row.value?.binding) return false;
    const expected = session;
    revoke();
    try {
      let revision = 0;
      await storage.update(expected.owner, (raw) => {
        const prior = recordOf(expected.owner, raw, row.value);
        revision = prior.revision + 1;
        return { ...prior, revision };
      });
      await bindingChanged(expected.owner, revision);
      return true;
    } catch (error) {
      send({ owner: expected.owner, kind: 'lock' });
      if (expected === session) {
        if (error instanceof InvalidPrivacyRecord) unavailable();
        else failed.value = true;
      }
      return false;
    }
  }

  /** Whether this tab may show amounts. With a PIN that takes a finished check. */
  const open = () =>
    !!row.value && !locked.value && !away.value && (!row.value.binding || !checking.value);

  /** Hiding acts before anything is awaited. The device hears of it after. */
  async function saveMask(value: boolean) {
    if (!session) return false;
    const { owner } = session;
    const from = account;
    const id = `${name}-${++hides}`;
    if (value) {
      hide();
      send({ owner, kind: 'hide', id });
    }
    if (value ? !row.value : !open()) return false;
    const action = ++maskAction;
    const pressed = hidings;
    /**
     * A show answers the hides this tab knew of when it was pressed. One it learned
     * of later, or finds on the device and cannot name, may be the newer choice.
     */
    const stands = (prior: PrivacyRecord) =>
      pressed === hidings &&
      (prior.hideGeneration <= (seen ?? 0) ||
        (prior.hideGeneration === (seen ?? 0) + 1 && heard.has(lastHide(prior) ?? '')));
    writing.value++;
    try {
      let saved!: PrivacyRecord;
      let kept = true;
      saves++;
      const update = storage.update(owner, (raw) => {
        const prior = recordOf(owner, raw, row.value);
        kept = value || stands(prior);
        if (value) saved = hiding(prior, id);
        else saved = kept ? showing(prior, heard) : prior;
        return saved;
      });
      saving = update.catch(() => {});
      await update;
      if (value) send({ owner, kind: 'hide', id, generation: saved.hideGeneration });
      if (from !== account) return false;
      if (saved.revision !== row.value?.revision) revoke(true);
      // Kept after a hide this tab never heard of: a reveal here did not answer that one.
      if (value && saved.hideGeneration > (seen ?? 0) + 1) {
        hidings++;
        temporary.value = false;
      }
      if (!value) catchUp(saved.hideGeneration, lastHide(saved));
      // A newer hide from another tab may have been heard while this was written.
      if (saved.hideGeneration >= (seen ?? 0)) {
        row.value = saved;
        seen = saved.hideGeneration;
      }
      if (action !== maskAction || !kept) return false;
      // A hide has acted already, and the person may have shown amounts here since.
      if (!value) {
        hidden.value = false;
        temporary.value = false;
      }
      failed.value = false;
      return true;
    } catch (error) {
      if (from === account && action === maskAction) {
        if (error instanceof InvalidPrivacyRecord) unavailable();
        else if (!value && row.value?.hidden === false) {
          // The hide was never kept, so there is nothing on the device to undo.
          hidden.value = false;
          temporary.value = false;
          return true;
        } else failed.value = true;
      }
      return false;
    } finally {
      writing.value--;
    }
  }

  function revealHere() {
    if (!open()) return;
    temporary.value = true;
    unread.value = false;
  }

  return {
    covered,
    closed,
    locked,
    masked,
    hidden: chosen,
    /** What the device keeps, which a reveal in this tab does not change. */
    saved: computed(() => row.value?.hidden),
    /** Hidden here and not on the device: a save failed, or another tab turned the setting off. */
    tabOnly: computed(() => chosen.value && row.value?.hidden === false && writing.value === 0),
    failed: computed(() => failed.value),
    hasPasskey: computed(() => !!row.value?.binding?.passkey),
    enabled: computed(() => !!row.value?.binding),
    receive,
    setSession,
    resume,
    background,
    interact,
    credentialTarget,
    unlock,
    cancel,
    lockNow,
    bindingChanged,
    bindingReset,
    saveMask,
    revealHere,
  };
}

export type Privacy = ReturnType<typeof createPrivacy>;
export const PRIVACY_KEY: InjectionKey<Privacy> = Symbol('privacy');

export function usePrivacy(): Privacy {
  const state = inject(PRIVACY_KEY);
  if (!state) throw new Error('No privacy state provided');
  return state;
}
