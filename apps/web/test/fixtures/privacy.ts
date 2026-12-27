/** Structurally valid device record for tests that supply their own verification. */
export function testBinding() {
  return {
    pin: { version: 1, iterations: 600_000, salt: new Uint8Array(16), digest: new Uint8Array(32) },
    failures: 0,
    retryAt: 0,
  };
}
