import { err, ok, type Result } from 'neverthrow';
import {
  StaleCredential as Stale,
  type Passkey,
  type PinVerifier,
  type Privacy,
  type PrivacyStorage,
} from '@/shared/privacy';
import {
  assertPasskey,
  available,
  InvalidResponse,
  register,
  supported,
} from '../infrastructure/webauthn';
import { newPin } from '../infrastructure/web-crypto';
import { digits, type PinError, type PinResult } from './device-lock';

type Target = NonNullable<ReturnType<Privacy['credentialTarget']>>;
export type PasskeyResult<T = void> = Result<
  T,
  PinError | 'unsupported' | 'cancelled' | 'rejected' | 'missing'
>;
type Step<T = void> = () => Promise<PasskeyResult<T>>;

function failure(error: unknown): PasskeyResult<never> {
  if (error instanceof Stale) return err('stale');
  if (error instanceof InvalidResponse) return err('rejected');
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'AbortError') return err('cancelled');
    if (error.name === 'NotFoundError') return err('missing');
    if (error.name === 'NotSupportedError') return err('unsupported');
  }
  return err('unavailable');
}

// Each callback runs once from a fresh gesture, with no I/O before WebAuthn.
function once<T>(target: Target, run: () => Promise<T>): Step<T> {
  let used = false;
  return async () => {
    if (used || !target.fresh()) return err('stale');
    used = true;
    try {
      if (!available()) return err('unsupported');
      return ok(await run());
    } catch (error) {
      return failure(error);
    }
  };
}

export function createPasskeys(
  privacy: Privacy,
  storage: PrivacyStorage,
  confirm: (pin: string) => Promise<PinResult>,
) {
  async function save(target: Target, update: { passkey: Passkey } | { pin: PinVerifier } | null) {
    if (!(await target.recheck())) throw new Stale();
    await target.update(storage, (raw) => {
      const row = target.record(raw);
      if (!row?.binding || !target.fresh()) throw new Stale();
      const binding = { ...row.binding, ...update, failures: 0, retryAt: 0 };
      if (!update) delete binding.passkey;
      return {
        ...row,
        revision: row.revision + 1,
        binding,
      };
    });
    await privacy.bindingChanged(target.owner, target.revision + 1);
  }

  async function prepare(pin: string): Promise<PasskeyResult<Step<Step>>> {
    privacy.cancel();
    const target = privacy.credentialTarget();
    if (!target || !privacy.enabled.value) return err('stale');
    if (!available()) return err('unsupported');
    const checked = await confirm(pin);
    if (checked.isErr()) return err(checked.error);
    if (!target.fresh()) return err('stale');
    return ok(
      once(target, async () => {
        const key = await register();
        if (!target.fresh()) throw new Stale();
        return once(target, async () => {
          await assertPasskey(key);
          await save(target, { passkey: key });
        });
      }),
    );
  }

  async function unlock(): Promise<PasskeyResult> {
    let result: PasskeyResult = err('stale');
    const opened = await privacy.unlock(async () => {
      const target = privacy.credentialTarget();
      if (!target?.passkey) {
        result = err('missing');
        return false;
      }
      const key = target.passkey;
      result = await once(target, async () => {
        await assertPasskey(key);
        // Verify session continuity before consuming another tab's PIN cooldown.
        if (!(await target.recheck())) throw new Stale();
        await target.update(storage, (raw) => {
          const row = target.record(raw);
          if (!row?.binding || !target.fresh()) throw new Stale();
          return { ...row, binding: { ...row.binding, failures: 0, retryAt: 0 } };
        });
      })();
      return result.isOk();
    });
    if (!opened && privacy.failed.value) return err('unavailable');
    return opened || result.isErr() ? result : err('stale');
  }

  async function remove(pin: string): Promise<PasskeyResult> {
    privacy.cancel();
    const target = privacy.credentialTarget();
    if (!target) return err('stale');
    if (!target.passkey) return err('missing');
    const checked = await confirm(pin);
    if (checked.isErr()) return err(checked.error);
    try {
      await save(target, null);
      return ok(undefined);
    } catch (error) {
      return failure(error);
    }
  }

  async function changePin(next: string, repeat: string): Promise<PasskeyResult> {
    if (!digits(next) || !digits(repeat)) return err('invalid');
    if (next !== repeat) return err('mismatch');
    privacy.cancel();
    const target = privacy.credentialTarget();
    if (!target) return err('stale');
    const key = target.passkey;
    if (!key) return err('missing');
    return once(target, async () => {
      await assertPasskey(key);
      await save(target, { pin: await newPin(next) });
    })();
  }

  return { supported, prepare, unlock, remove, changePin };
}
