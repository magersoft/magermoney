export const iterations = 600_000;

export interface PinVerifier {
  version: 1;
  iterations: typeof iterations;
  salt: Uint8Array<ArrayBuffer>;
  digest: Uint8Array<ArrayBuffer>;
}

export interface Binding extends Record<string, unknown> {
  pin: PinVerifier;
  failures: number;
  retryAt: number;
}

export function bindingOf(raw: Record<string, unknown> | null): Binding {
  const binding = raw as Binding | null;
  const pin = binding?.pin;
  if (
    !binding ||
    pin?.version !== 1 ||
    pin.iterations !== iterations ||
    !(pin.salt instanceof Uint8Array) ||
    pin.salt.length !== 16 ||
    !(pin.digest instanceof Uint8Array) ||
    pin.digest.length !== 32 ||
    !Number.isInteger(binding.failures) ||
    binding.failures < 0 ||
    binding.failures >= 5 ||
    !Number.isSafeInteger(binding.retryAt) ||
    binding.retryAt < 0 ||
    (binding.failures > 0 && binding.retryAt !== 0)
  )
    throw new Error('Invalid PIN binding');
  return binding;
}
