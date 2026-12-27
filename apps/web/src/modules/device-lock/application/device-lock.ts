import { err, ok, type Result } from 'neverthrow';
import { privacyStorage, recordOf, type Privacy } from '@/shared/privacy';
import { newPin } from '../infrastructure/web-crypto';

export type PinResult = Result<void, 'invalid' | 'mismatch' | 'unavailable' | 'stale'>;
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
      return err(error instanceof Stale ? 'stale' : 'unavailable');
    }
  }

  return { enroll };
}

class Stale extends Error {}
