import {
  inject,
  provide,
  readonly,
  ref,
  shallowRef,
  type Component,
  type InjectionKey,
  type Ref,
  type ShallowRef,
} from 'vue';
import { retryingImport } from '@/shared/layout/lazy-component';
import type { Privacy } from '@/shared/privacy';

type DeviceLock = ReturnType<(typeof import('@/modules/device-lock'))['createDeviceLock']>;

/**
 * What the lock screen gives the ways to open it (TASK-121): PIN, passkey,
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
   */
  attempt<T>(check: () => Promise<T>): Promise<T | undefined>;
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
  const busy = ref(false);
  let latest = 0;
  const fetchLock = retryingImport(() => import('@/modules/device-lock'), 'createDeviceLock');

  /** Its code is fetched only by those who have a lock, and is precached for everyone (ADR 0024). */
  async function load() {
    if (lock.value) return;
    try {
      const { createDeviceLock } = await fetchLock();
      lock.value ??= createDeviceLock(privacy);
      missing.value = 0;
    } catch {
      missing.value++;
    }
  }

  async function attempt<T>(check: () => Promise<T>): Promise<T | undefined> {
    const mine = ++latest;
    busy.value = true;
    try {
      const answer = await check();
      return mine === latest ? answer : undefined;
    } catch (error) {
      if (mine === latest) throw error;
      return undefined;
    } finally {
      if (mine === latest) busy.value = false;
    }
  }

  /** `privacy.cancel` withdraws the answer. A stalled IndexedDB may never give one, so nobody waits for it. */
  function cancel() {
    latest++;
    busy.value = false;
    privacy.cancel();
  }

  provide(LOCK_GATE_KEY, { failed: privacy.failed, lock, busy: readonly(busy), attempt });
  return { load, missing: readonly(missing), busy: readonly(busy), cancel };
}
