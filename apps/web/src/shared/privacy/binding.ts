export const pinIterations = 600_000;

export interface PinVerifier {
  version: 1;
  iterations: number;
  salt: Uint8Array<ArrayBuffer>;
  digest: Uint8Array<ArrayBuffer>;
}

export interface Binding extends Record<string, unknown> {
  pin: PinVerifier;
  failures: number;
  retryAt: number;
}

export function validBinding(binding: Binding): boolean {
  const pin = binding?.pin;
  return (
    typeof binding === 'object' &&
    !Array.isArray(binding) &&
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
    a.pin.iterations === b.pin.iterations &&
    a.pin.salt.every((byte, i) => byte === b.pin.salt[i]) &&
    a.pin.digest.every((byte, i) => byte === b.pin.digest[i])
  );
}
