import {
  computed,
  inject,
  provide,
  readonly,
  ref,
  shallowRef,
  type Component,
  type InjectionKey,
} from 'vue';
import type { Ref, ShallowRef } from 'vue';
import { retryingImport } from '@/shared/layout/lazy-component';
import type { Privacy } from '@/shared/privacy';
import { createAttempt, type Hold } from '@/shared/privacy/attempt';

type DeviceLock = ReturnType<(typeof import('@/modules/device-lock'))['createDeviceLock']>;

/**
 * What the lock screen gives the ways to open it (`UnlockMethods`): PIN, passkey,
 * "Forgot PIN". They are one component, provided under `UNLOCK_METHODS_KEY`,
 * and it stays mounted for as long as the lock is shut, also while the lock is
 * read again. The screen itself owns the retry of a failed read and the cancel
 * of a check that hangs.
 */
export interface LockGate {
  /** The lock could not be read: offer recovery first, whatever a check has answered. */
  failed: Readonly<Ref<boolean>>;
  /**
   * The PIN module once it has loaded, `null` before that and for as long as it
   * fails to. A passkey needs it before the press, not after.
   */
  lock: Readonly<ShallowRef<DeviceLock | null>>;
  /** A check is on its way. */
  busy: Readonly<Ref<boolean>>;
  /**
   * Runs one check. Called from the press itself, because WebAuthn asks for the
   * gesture. `undefined` when the check was cancelled or another one has begun:
   * then there is nothing to show, its answer is no longer about this screen.
   * What a check waits for before it asks goes through `hold`.
   */
  attempt<T>(check: (hold: Hold) => Promise<T>): Promise<T | undefined>;
  /** The PIN module as soon as it is here, asked for again if it did not load. `null`: not this time. */
  ready(): Promise<DeviceLock | null>;
}

export const LOCK_GATE_KEY: InjectionKey<LockGate> = Symbol('mm:lock-gate');
export const UNLOCK_METHODS_KEY: InjectionKey<Component> = Symbol('mm:unlock-methods');

export function useLockGate(): LockGate {
  const gate = inject(LOCK_GATE_KEY);
  if (!gate) throw new Error('The ways to unlock belong on the lock screen');
  return gate;
}

/** For the lock screen alone. */
export function provideLockGate(privacy: Privacy) {
  const lock = shallowRef<DeviceLock | null>(null);
  /** How many times in a row the module did not load. */
  const missing = ref(0);
  const { busy, slow, run, stop } = createAttempt(privacy);
  const fetchLock = retryingImport(() => import('@/modules/device-lock'), 'createDeviceLock');

  let loading: Promise<void> | undefined;
  /** Its code is fetched only by those who have a lock, and is precached for everyone (ADR 0024). */
  function load() {
    return (loading ??= fetchOnce().finally(() => (loading = undefined)));
  }
  async function fetchOnce() {
    if (lock.value) return;
    try {
      const { createDeviceLock } = await fetchLock();
      lock.value ??= createDeviceLock(privacy);
      missing.value = 0;
    } catch {
      missing.value++;
    }
  }

  const ready = () => load().then(() => lock.value);
  provide(LOCK_GATE_KEY, { failed: privacy.failed, lock, busy, attempt: run, ready });
  const loaded = computed(() => lock.value !== null);
  return { load, loaded, missing: readonly(missing), busy, slow, cancel: stop };
}
