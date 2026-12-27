import { pinIterations as iterations, type PinVerifier } from '@/shared/privacy';

export async function derive(pin: string, salt: PinVerifier['salt']) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    key,
    256,
  );
  return new Uint8Array(bits);
}

export async function newPin(pin: string): Promise<PinVerifier> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { version: 1, iterations, salt, digest: await derive(pin, salt) };
}
