export const iterations = 600_000;

export interface PinVerifier {
  version: 1;
  iterations: typeof iterations;
  salt: Uint8Array<ArrayBuffer>;
  digest: Uint8Array<ArrayBuffer>;
}
