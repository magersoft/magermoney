export const pinIterations = 600_000;

export interface PinVerifier {
  version: 1;
  iterations: number;
  salt: Uint8Array<ArrayBuffer>;
  digest: Uint8Array<ArrayBuffer>;
}

export interface Passkey {
  id: string;
  handle: string;
  publicKey: string;
  rpId: string;
  algorithm: -7;
  transports?: string[];
}

export interface Binding extends Record<string, unknown> {
  passkey?: Passkey;
  pin: PinVerifier;
  failures: number;
  retryAt: number;
}

export function validBinding(binding: Binding): boolean {
  const pin = binding?.pin;
  const key = binding?.passkey;
  return (
    typeof binding === 'object' &&
    !Array.isArray(binding) &&
    (key === undefined ||
      (key?.algorithm === -7 &&
        (key.transports === undefined ||
          (Array.isArray(key.transports) &&
            key.transports.every((item) => typeof item === 'string'))) &&
        typeof key.rpId === 'string' &&
        !!key.rpId &&
        typeof key.id === 'string' &&
        /^[A-Za-z0-9_-]{2,1364}$/.test(key.id) &&
        typeof key.handle === 'string' &&
        /^[A-Za-z0-9_-]{43}$/.test(key.handle) &&
        typeof key.publicKey === 'string' &&
        /^[A-Za-z0-9_-]{122}$/.test(key.publicKey))) &&
    pin?.version === 1 &&
    Number.isInteger(pin.iterations) &&
    pin.iterations >= 600_000 &&
    pin.iterations <= 1_200_000 &&
    pin.salt instanceof Uint8Array &&
    pin.salt.length === 16 &&
    pin.digest instanceof Uint8Array &&
    pin.digest.length === 32 &&
    Number.isInteger(binding.failures) &&
    binding.failures >= 0 &&
    binding.failures < 5 &&
    Number.isSafeInteger(binding.retryAt) &&
    binding.retryAt >= 0 &&
    (binding.failures === 0 || binding.retryAt === 0)
  );
}

// Attempts may change independently. A different verifier requires a new revision.
export function sameVerifier(a: Binding | null, b: Binding | null): boolean {
  if (!a || !b) return a === b;
  return (
    a.passkey?.id === b.passkey?.id &&
    a.passkey?.handle === b.passkey?.handle &&
    a.passkey?.publicKey === b.passkey?.publicKey &&
    a.passkey?.rpId === b.passkey?.rpId &&
    a.passkey?.transports?.length === b.passkey?.transports?.length &&
    (a.passkey?.transports?.every((item, i) => item === b.passkey?.transports?.[i]) ?? true) &&
    a.pin.iterations === b.pin.iterations &&
    a.pin.salt.every((byte, i) => byte === b.pin.salt[i]) &&
    a.pin.digest.every((byte, i) => byte === b.pin.digest[i])
  );
}
