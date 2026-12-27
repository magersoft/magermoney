import { err, ok, type Result } from 'neverthrow';
import { privacyStorage, StaleCredential as Stale, type Privacy } from '@/shared/privacy';
import { derive, newPin, supported } from '../infrastructure/web-crypto';

export type PinError =
  | 'invalid'
  | 'mismatch'
  | 'crypto-unavailable'
  | 'unavailable'
  | 'stale'
  | 'wrong'
  | { retryAfterMs: number };
export type PinResult<T = void> = Result<T, PinError>;

const pause = 30_000;
type Target = NonNullable<ReturnType<Privacy['credentialTarget']>>;
type Action = { kind: 'unlock' | 'disable' | 'confirm' } | { kind: 'change'; next: string };

function failure(error: unknown) {
  return err(error instanceof Stale ? ('stale' as const) : ('unavailable' as const));
}
export const digits = (value: string) => typeof value === 'string' && /^[0-9]{6}$/.test(value);

function equalBytes(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (const [i, byte] of a.entries()) difference |= byte ^ b[i]!;
  return difference === 0;
}

export function createDeviceLock(privacy: Privacy, storage = privacyStorage) {
  // Only wall time is comparable across documents that lived through different
  // periods of sleep. Locally keep a floor for a pause we have already seen.
  let observed: { owner: string; deadline: number; until: number } | undefined;
  function waitLeft(owner: string, deadline: number, time = Date.now()) {
    if (!deadline) return 0;
    const wall = Math.min(pause, deadline - time);
    const mono = Math.floor(performance.now());
    if (observed?.owner !== owner || observed.deadline !== deadline)
      observed = { owner, deadline, until: mono + Math.max(0, wall) };
    return Math.min(pause, Math.max(0, wall, observed.until - mono));
  }

  async function enroll(pin: string, repeat: string): Promise<PinResult> {
    if (!supported()) return err('crypto-unavailable');
    if (!digits(pin) || !digits(repeat)) return err('invalid');
    if (pin !== repeat) return err('mismatch');
    const target = privacy.credentialTarget();
    if (!target || privacy.enabled.value) return err('stale');
    const { owner, revision } = target;
    try {
      const verifier = await newPin(pin);
      if (!(await target.recheck())) return err(privacy.failed.value ? 'unavailable' : 'stale');
      await target.update(storage, (raw) => {
        const row = target.record(raw);
        if (!row || row.binding) throw new Stale();
        return {
          ...row,
          revision: revision + 1,
          binding: { pin: verifier, failures: 0, retryAt: 0 },
        };
      });
      await privacy.bindingChanged(owner, revision + 1);
      return ok(undefined);
    } catch (error) {
      return failure(error);
    }
  }

  function checked(target: Target, raw: unknown) {
    const row = target.record(raw);
    if (!row?.binding) throw new Stale();
    return { ...row, binding: row.binding };
  }

  async function read(target: Target) {
    const { owner } = target;
    let { binding } = checked(target, await storage.get(owner));
    // Rebase an implausibly distant deadline once after a wall clock rollback.
    if (binding.retryAt - Date.now() > pause) {
      await target.update(storage, (raw) => {
        const row = checked(target, raw);
        binding = { ...row.binding, retryAt: Math.min(row.binding.retryAt, Date.now() + pause) };
        return { ...row, binding };
      });
    }
    return binding;
  }

  async function remaining(): Promise<PinResult<number>> {
    const target = privacy.credentialTarget();
    if (!target) return err('stale');
    try {
      return ok(waitLeft(target.owner, (await read(target)).retryAt));
    } catch (error) {
      return failure(error);
    }
  }

  async function verify(pin: string, action: Action): Promise<PinResult> {
    if (!supported()) return err('crypto-unavailable');
    if (!digits(pin)) return err('invalid');
    const target = privacy.credentialTarget();
    if (!target) return err('stale');
    try {
      const before = await read(target);
      const wait = waitLeft(target.owner, before.retryAt);
      if (wait > 0) return err({ retryAfterMs: wait });
      const digest = await derive(pin, before.pin.salt, before.pin.iterations);
      const matches = equalBytes(digest, before.pin.digest);
      const replacement =
        matches && action.kind === 'change' ? await newPin(action.next) : undefined;
      if (matches && action.kind !== 'unlock' && !(await target.recheck()))
        return err(privacy.failed.value ? 'unavailable' : 'stale');
      let result: PinResult = err('stale');
      // Crypto runs outside IndexedDB. Decide against the latest counter and
      // deadline inside the same transaction that records the outcome.
      await target.update(storage, (raw) => {
        const row = checked(target, raw);
        const { binding } = row;
        const time = Date.now();
        const retryAfterMs = waitLeft(target.owner, binding.retryAt, time);
        if (retryAfterMs > 0) {
          result = err({ retryAfterMs });
          return row;
        }
        if (matches) {
          result = ok(undefined);
          if (action.kind === 'confirm') return row;
          return {
            ...row,
            revision: action.kind === 'unlock' ? row.revision : row.revision + 1,
            binding:
              action.kind === 'disable'
                ? null
                : { ...binding, pin: replacement ?? binding.pin, failures: 0, retryAt: 0 },
          };
        }
        const failures = (binding.failures + 1) % 5;
        result = failures
          ? err('wrong')
          : err({ retryAfterMs: waitLeft(target.owner, time + pause, time) });
        return { ...row, binding: { ...binding, failures, retryAt: failures ? 0 : time + pause } };
      });
      if (result.isOk() && action.kind !== 'unlock' && action.kind !== 'confirm')
        await privacy.bindingChanged(target.owner, target.revision + 1);
      return result;
    } catch (error) {
      return failure(error);
    }
  }

  async function unlock(pin: string): Promise<PinResult> {
    let result: PinResult = err('stale');
    const opened = await privacy.unlock(async () => {
      result = await verify(pin, { kind: 'unlock' });
      return result.isOk();
    });
    if (result.isErr() && result.error !== 'stale') return result;
    if (!opened && privacy.failed.value) return err('unavailable');
    return opened || result.isErr() ? result : err('stale');
  }

  async function change(current: string, next: string, repeat: string): Promise<PinResult> {
    if (!digits(next) || !digits(repeat)) return err('invalid');
    if (next !== repeat) return err('mismatch');
    return verify(current, { kind: 'change', next });
  }

  function disable(current: string) {
    return verify(current, { kind: 'disable' });
  }

  async function passkeys() {
    const { createPasskeys } = await import('./passkeys');
    return createPasskeys(privacy, storage, (pin) => verify(pin, { kind: 'confirm' }));
  }

  return { supported, enroll, remaining, unlock, change, disable, passkeys };
}

export type DeviceLock = ReturnType<typeof createDeviceLock>;
export type Passkeys = Awaited<ReturnType<DeviceLock['passkeys']>>;
