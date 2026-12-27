import { inject, readonly, ref, watch, type InjectionKey } from 'vue';
import { err, ok, type Result } from 'neverthrow';
import {
  lockRevision,
  privacyStorage,
  resetBinding,
  shortLived,
  type Privacy,
  type PrivacySession,
} from '@/shared/privacy';
import { deviceSession } from '../infrastructure/device-session';
import { useSessionStore } from '../infrastructure/session-store';
import { supabase } from '../infrastructure/supabase';

/**
 * The lock stays, whatever the error, and so does the session, unless
 * `cancel` answered `leaving`.
 *
 * - `offline`: the sign-in server did not answer. Trying again at once makes sense.
 * - `later`: the session has to be refreshed first and that did not work. The
 *   SDK asks the server again only a minute later, connection or not.
 * - `unreadable`: the device's store cannot be read.
 * - `unavailable`: the store cannot be written, for want of space as a rule.
 * - `stale`: there is no lock here, the session changed, or it was cancelled.
 */
export type PinResetError = 'offline' | 'later' | 'unreadable' | 'unavailable' | 'stale';
/**
 * - `leaving`: the session is already ending, so sign-in opens anyway. The request
 *   is off and the lock stays.
 * - `unavailable`: the request could not be deleted from the device.
 */
export type PinResetCancelError = 'leaving' | 'unavailable';
/**
 * - `working`: signed in again, the lock is being removed.
 * - `done`: PIN and passkey are gone. Offer a new lock, then `dismiss()`.
 * - `unavailable`: signed in, but the device cannot write. The lock stays, `retry()` repeats.
 * - `unreadable`: the same, but the device's store cannot even be read.
 * - `expired`: `retry()` came more than five minutes after the sign-in. Only a new `start()` helps.
 * - `rejected`: the request was cancelled, replaced or already used. The lock stays.
 */
export type PinResetState =
  'working' | 'done' | 'unavailable' | 'unreadable' | 'expired' | 'rejected' | null;

/** Kept next to the lock and shared by the tabs. Never a token. */
interface Intent extends PrivacySession {
  id: string;
  /** Of the lock to remove, `null` when its row could not be read. */
  revision: number | null;
}
const KEY = 'pin-reset';

/**
 * "Forgot PIN" (ADR 0024): the lock comes off after a new sign-in of its owner,
 * begun for this request.
 *
 * The request's number travels in the callback address, and only the callback
 * that exchanged a code calls `settle` with the session it got for it. So a
 * token refresh, a session read back from the device or another tab's event
 * cannot remove the lock: none of them comes through here.
 */
export function createPinReset(privacy: Privacy, storage = privacyStorage, client = supabase) {
  const auth = useSessionStore();
  const state = ref<PinResetState>(null);
  // A finished sign-in of this tab. In memory only: after a reload the person asks again.
  // It opens the lock without a PIN, so it is as short as any other proof (ADR 0024).
  let proof: (PrivacySession & { id: string; fresh: () => boolean }) | undefined;
  // The number for the sign-in address, and the attempt `cancel` can still stop.
  let carried: string | undefined;
  let active: string | undefined;
  let starting: ReturnType<typeof begin> | undefined;
  // The sign-out has begun and nobody has signed in since: too late to stay.
  let leaving = false;

  function dismiss() {
    proof = undefined;
    state.value = null;
  }
  watch(
    () => auth.identity,
    (identity) => {
      dismiss();
      if (identity) leaving = false;
    },
    { flush: 'sync' },
  );
  // The PIN or passkey worked after all. What the sign-in proved must not
  // outlive that visit: the next person at the gate may be someone else.
  // A reset that failed is old news by then too. `done` waits for its answer.
  watch(privacy.locked, (locked) => void (!locked && state.value !== 'done' && dismiss()), {
    flush: 'sync',
  });

  /** Forgets the request with this number, or any request. */
  function discard(id?: string) {
    return storage.update(KEY, (raw) =>
      id === undefined || (raw as Intent | undefined)?.id === id ? undefined : raw,
    );
  }

  async function begin(): Promise<Result<void, PinResetError>> {
    const before = auth.identity;
    if (!before) return err('stale');
    if (!navigator.onLine) return err('offline');
    const id = (active = crypto.randomUUID());
    let failure: PinResetError = 'unreadable';
    try {
      const revision = await lockRevision(storage, before.owner);
      if (revision === undefined || auth.identity !== before) return err('stale');
      const { owner, sessionId } = before;
      failure = 'unavailable';
      await storage.update(KEY, () => ({ id, owner, sessionId, revision }) satisfies Intent);
    } catch {
      return err(failure);
    }
    if (active === id) carried = id;
    failure = 'later';
    try {
      const provider = client().auth;
      // The SDK drops the local session even when the server cannot be
      // reached, and there would be no way to sign in again. Ask first.
      const { error } = await provider.getUser();
      const status = error?.status ?? 0;
      const answered = !error || (status >= 400 && status < 500 && status !== 429);
      // With a token that has run out the question itself may not have left the device.
      if (!answered && !deviceSession()?.expired) failure = 'offline';
      // The provider ends whatever session the device holds. A tab that missed
      // a change of person must not end theirs (ADR 0017).
      const holder = deviceSession();
      if (holder && auth.identity === before && holder.user.id !== before.owner)
        auth.follow(holder.user, holder.sessionId);
      // Not the app's own sign-out: that one clears the device (ADR 0011).
      if (answered && active === id && auth.identity === before) {
        leaving = true;
        await provider.signOut({ scope: 'local' });
      }
    } catch {
      // Whether the session is still here decides below.
    }
    if (auth.identity) leaving = false;
    const wanted = active === id;
    if (wanted && !auth.identity) return ok(undefined);
    if (carried === id) carried = undefined;
    await discard(id).catch(() => undefined);
    return err(wanted && auth.identity === before ? failure : 'stale');
  }

  /** Ends the session as a lapse does (ADR 0015). The router then opens sign-in. */
  function start() {
    if (starting) return starting;
    const attempt = begin().finally(() => {
      if (starting === attempt) starting = undefined;
    });
    return (starting = attempt);
  }

  /** The number for the sign-in address, handed out once. */
  function takeId() {
    const id = carried;
    carried = undefined;
    return id;
  }

  /** On sign-in with the number from its address, so an old page cannot end a
   * newer request. At the gate, before leaving, without one. */
  async function cancel(id?: string): Promise<Result<void, PinResetCancelError>> {
    const late = id === undefined && leaving;
    if (id === undefined || id === active) active = carried = starting = undefined;
    try {
      await discard(id);
    } catch {
      // Harmless on the way out: the address of the sign-in carries no number.
      if (!late) return err('unavailable');
    }
    return late ? err('leaving') : ok(undefined);
  }

  async function retry() {
    const attempt = proof;
    if (!attempt) return;
    const current = () => proof === attempt;
    // Asked at the press and again inside the write. A timer would sleep with the tab.
    const valid = () => current() && attempt.fresh();
    state.value = 'working';
    let failure: PinResetState = 'unreadable';
    try {
      const intent = (await storage.get(KEY)) as Intent | undefined;
      failure = 'unavailable';
      const asked =
        valid() &&
        intent?.id === attempt.id &&
        intent.owner === attempt.owner &&
        intent.sessionId !== attempt.sessionId;
      // The new revision spends the request even if deleting it fails.
      const revision = asked
        ? await resetBinding(storage, attempt.owner, intent.revision, valid)
        : undefined;
      if (current()) {
        proof = undefined;
        if (revision !== undefined) state.value = 'done';
        // Someone else's request is not news for the person who signed in.
        else if (intent && intent.owner !== attempt.owner) state.value = null;
        else state.value = attempt.fresh() ? 'rejected' : 'expired';
      }
      await discard().catch(() => undefined);
      if (revision !== undefined) await privacy.bindingReset(attempt.owner, revision);
    } catch {
      if (current()) state.value = failure;
    }
  }

  /** The callback signed someone in. Without a number it is an ordinary sign-in, which ends any request. */
  async function settle(id: string | null, session: PrivacySession | null) {
    if (!id || !session?.sessionId) return void (await discard().catch(() => undefined));
    proof = { id, ...session, fresh: shortLived() };
    await retry();
  }

  return { state: readonly(state), start, takeId, cancel, settle, retry, dismiss };
}

export type PinReset = ReturnType<typeof createPinReset>;
export const PIN_RESET_KEY: InjectionKey<PinReset> = Symbol('pin-reset');

export function usePinReset(): PinReset {
  const reset = inject(PIN_RESET_KEY);
  if (!reset) throw new Error('No PIN reset provided');
  return reset;
}
