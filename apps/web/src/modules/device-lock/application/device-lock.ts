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
type Action = { kind: 'unlock' | 'disable' } | { kind: 'change'; next: string };

function failure(error: unknown) {
  return err(error instanceof Stale ? ('stale' as const) : ('unavailable' as const));
}
const digits = (value: string) => typeof value === 'string' && /^[0-9]{6}$/.test(value);

function equalBytes(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (const [i, byte] of a.entries()) difference |= byte ^ b[i]!;
  return difference === 0;
}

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

  async function verify(pin: string, action: Action): Promise<PinResult> {
    if (!digits(pin)) return err('invalid');
    const target = privacy.credentialTarget();
    if (!target) return err('stale');
    try {
      const before = await read(target);
      const wait = before.retryAt - now();
      if (wait > 0) return err({ retryAfterMs: wait });
      const digest = await derive(pin, before.pin.salt);
      const matches = equalBytes(digest, before.pin.digest);
      const replacement =
        matches && action.kind === 'change' ? await newPin(action.next) : undefined;
      if (matches && action.kind !== 'unlock' && !(await target.recheck())) return err('stale');
      let result: PinResult = err('stale');
      // Crypto runs outside IndexedDB. Decide against the latest counter and
      // deadline inside the same transaction that records the outcome.
      await storage.update(target.owner, (raw) => {
        const row = checked(target, raw);
        const { binding } = row;
        if (
          !equalBytes(binding.pin.salt, before.pin.salt) ||
          !equalBytes(binding.pin.digest, before.pin.digest)
        )
          throw new Error('Inconsistent PIN binding');
        const time = now();
        if (binding.retryAt > time) {
          result = err({ retryAfterMs: binding.retryAt - time });
          return row;
        }
        if (matches) {
          result = ok(undefined);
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
        result = failures ? err('wrong') : err({ retryAfterMs: pause });
        return { ...row, binding: { ...binding, failures, retryAt: failures ? 0 : time + pause } };
      });
      if (result.isOk() && action.kind !== 'unlock')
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

  return { enroll, remaining, unlock, change, disable };
}

class Stale extends Error {}
