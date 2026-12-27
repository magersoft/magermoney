import { err, ok, type Result } from 'neverthrow';
import { privacyStorage, recordOf, type Privacy } from '@/shared/privacy';
import { bindingOf } from '../domain/types';
import { derive, newPin } from '../infrastructure/web-crypto';

export type PinResult<T = void> = Result<
  T,
  'invalid' | 'mismatch' | 'unavailable' | 'stale' | 'wrong' | { retryAfterMs: number }
>;

const pause = 30_000;
// Shared monotonic timeline across windows and reloads, independent of Date.now().
const now = () => Math.floor(performance.timeOrigin + performance.now());
type Target = NonNullable<ReturnType<Privacy['credentialTarget']>>;

function failure(error: unknown) {
  return err(error instanceof Stale ? ('stale' as const) : ('unavailable' as const));
}
const digits = (value: string) => typeof value === 'string' && /^[0-9]{6}$/.test(value);

export function createDeviceLock(privacy: Privacy, storage = privacyStorage) {
  async function enroll(pin: string, repeat: string): Promise<PinResult> {
    if (!digits(pin) || !digits(repeat)) return err('invalid');
    if (pin !== repeat) return err('mismatch');
    const target = privacy.credentialTarget();
    if (!target || privacy.enabled.value) return err('stale');
    const { owner, revision } = target;
    try {
      const verifier = await newPin(pin);
      if (!(await target.recheck())) return err('stale');
      await storage.update(owner, (raw) => {
        const row = recordOf(owner, raw);
        if (!target.current() || row.revision !== revision || row.binding) throw new Stale();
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
    const row = recordOf(target.owner, raw);
    if (!target.current() || row.revision !== target.revision || !row.binding) throw new Stale();
    return { ...row, binding: bindingOf(row.binding) };
  }

  async function read(target: Target) {
    const { owner } = target;
    let { binding } = checked(target, await storage.get(owner));
    // A restarted browser may have a new clock origin. Bound the wait once,
    // persist the correction and keep the peer's latest attempts.
    if (binding.retryAt - now() > pause) {
      await storage.update(owner, (raw) => {
        const row = checked(target, raw);
        binding = { ...row.binding, retryAt: Math.min(row.binding.retryAt, now() + pause) };
        return { ...row, binding };
      });
    }
    return binding;
  }

  async function remaining(): Promise<PinResult<number>> {
    const target = privacy.credentialTarget();
    if (!target) return err('stale');
    try {
      return ok(Math.max(0, (await read(target)).retryAt - now()));
    } catch (error) {
      return failure(error);
    }
  }

  async function verify(pin: string): Promise<PinResult> {
    const target = privacy.credentialTarget();
    if (!target) return err('stale');
    try {
      const before = await read(target);
      const wait = before.retryAt - now();
      if (wait > 0) return err({ retryAfterMs: wait });
      const digest = await derive(pin, before.pin.salt);
      let result: PinResult = err('stale');
      // Crypto runs outside IndexedDB. Decide against the latest counter and
      // deadline inside the same transaction that records the outcome.
      await storage.update(target.owner, (raw) => {
        const row = checked(target, raw);
        const { binding } = row;
        const time = now();
        if (binding.retryAt > time) {
          result = err({ retryAfterMs: binding.retryAt - time });
          return row;
        }
        let difference = 0;
        for (const [i, byte] of digest.entries()) difference |= byte ^ binding.pin.digest[i]!;
        if (!difference) {
          result = ok(undefined);
          return { ...row, binding: { ...binding, failures: 0, retryAt: 0 } };
        }
        const failures = (binding.failures + 1) % 5;
        result = failures ? err('wrong') : err({ retryAfterMs: pause });
        return { ...row, binding: { ...binding, failures, retryAt: failures ? 0 : time + pause } };
      });
      return result;
    } catch (error) {
      return failure(error);
    }
  }

  async function unlock(pin: string): Promise<PinResult> {
    if (!digits(pin)) return err('invalid');
    let result: PinResult = err('stale');
    const opened = await privacy.unlock(async () => {
      result = await verify(pin);
      return result.isOk();
    });
    return opened || result.isErr() ? result : err('stale');
  }

  return { enroll, remaining, unlock };
}

class Stale extends Error {}
