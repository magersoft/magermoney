import type { Passkey } from '@/shared/privacy';

export function available() {
  try {
    const response = globalThis.AuthenticatorAttestationResponse?.prototype;
    return (
      globalThis.isSecureContext === true &&
      globalThis.top === globalThis.self &&
      typeof globalThis.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable ===
        'function' &&
      typeof navigator.credentials?.create === 'function' &&
      typeof navigator.credentials.get === 'function' &&
      typeof response?.getPublicKey === 'function' &&
      typeof response.getPublicKeyAlgorithm === 'function' &&
      typeof response.getAuthenticatorData === 'function' &&
      typeof globalThis.crypto?.subtle?.verify === 'function' &&
      typeof crypto.subtle.importKey === 'function' &&
      typeof crypto.subtle.digest === 'function' &&
      typeof crypto.getRandomValues === 'function'
    );
  } catch {
    return false;
  }
}

export async function supported() {
  try {
    return (
      available() && (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable())
    );
  } catch {
    return false;
  }
}

const random = () => crypto.getRandomValues(new Uint8Array(32));
const encode = (data: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(data)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
const decode = (value: string) =>
  Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const hash = (data: BufferSource) => crypto.subtle.digest('SHA-256', data);

export class InvalidResponse extends Error {}

export class ProviderError extends Error {
  constructor(readonly reason: 'cancelled' | 'missing' | 'unsupported' | 'provider-unavailable') {
    super();
  }
}

// DOMException names overlap with IndexedDB failures. Classify them at the API boundary.
async function request(run: () => Promise<Credential | null>) {
  try {
    return (await run()) as PublicKeyCredential | null;
  } catch (error) {
    if (error instanceof DOMException) {
      if (error.name === 'NotAllowedError' || error.name === 'AbortError')
        throw new ProviderError('cancelled');
      if (error.name === 'NotFoundError') throw new ProviderError('missing');
      if (error.name === 'NotSupportedError') throw new ProviderError('unsupported');
    }
    throw new ProviderError('provider-unavailable');
  }
}

function check(valid: unknown): asserts valid {
  if (!valid) throw new InvalidResponse();
}

async function validate(
  credential: PublicKeyCredential,
  challenge: ArrayBuffer,
  type: 'webauthn.create' | 'webauthn.get',
  data: ArrayBuffer,
) {
  const client = JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(credential.response.clientDataJSON),
  );
  check(
    credential.type === 'public-key' &&
      credential.rawId.byteLength > 0 &&
      credential.rawId.byteLength <= 1023 &&
      credential.id === encode(credential.rawId),
  );
  check(
    client.type === type &&
      client.challenge === encode(challenge) &&
      client.origin === location.origin &&
      (client.crossOrigin === false || client.crossOrigin === undefined) &&
      client.topOrigin === undefined,
  );
  const auth = new Uint8Array(data);
  const rp = await hash(new TextEncoder().encode(location.hostname));
  check(auth.length >= 37 && new Uint8Array(rp).every((byte, i) => auth[i] === byte));
  const flags = auth[32]!;
  check((flags & 5) === 5); // UP and UV
  check(!(flags & 16) || flags & 8); // BS implies BE
  check(!!(flags & 64) === (type === 'webauthn.create'));
}

export async function register(signal: AbortSignal): Promise<Passkey> {
  const challenge = random();
  const handle = random();
  const credential = await request(() =>
    navigator.credentials.create({
      signal,
      publicKey: {
        challenge,
        rp: { id: location.hostname, name: 'Magermoney' },
        user: { id: handle, name: 'Magermoney', displayName: 'Magermoney' },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          residentKey: 'required',
          requireResidentKey: true,
          userVerification: 'required',
        },
        attestation: 'none',
      },
    }),
  );
  check(credential);
  const response = credential.response as AuthenticatorAttestationResponse;
  const data = response.getAuthenticatorData();
  await validate(credential, challenge.buffer, 'webauthn.create', data);
  // AAGUID (16 bytes) follows the 37-byte header, then the length and id.
  check(
    data.byteLength > 55 &&
      new DataView(data).getUint16(53) === credential.rawId.byteLength &&
      data.byteLength > 55 + credential.rawId.byteLength &&
      encode(data.slice(55, 55 + credential.rawId.byteLength)) === credential.id,
  );
  const key = response.getPublicKey();
  check(response.getPublicKeyAlgorithm() === -7 && key?.byteLength === 91);
  const transports = response.getTransports?.();
  return {
    ...(transports?.length ? { transports } : {}),
    id: credential.id,
    handle: encode(handle.buffer),
    publicKey: encode(key),
    algorithm: -7,
    rpId: location.hostname,
  };
}

// WebAuthn ES256 uses DER. Web Crypto expects two unsigned 32-byte integers.
// Only short lengths and minimal, positive INTEGERs fit a P-256 signature.
function signatureBytes(signature: ArrayBuffer) {
  const der = new Uint8Array(signature);
  check(der.length <= 72 && der[0] === 0x30 && der[1] === der.length - 2);
  const raw = new Uint8Array(64);
  let cursor = 2;
  for (const end of [32, 64]) {
    check(der[cursor++] === 2);
    const length = der[cursor++]!;
    const start = cursor;
    cursor += length;
    check(length > 0 && cursor <= der.length && der[start]! < 128);
    const pad = der[start] === 0 ? 1 : 0;
    check(!pad || (length > 1 && der[start + 1]! >= 128));
    check(length - pad <= 32);
    raw.set(der.subarray(start + pad, cursor), end - length + pad);
  }
  check(cursor === der.length);
  return raw;
}

export async function assertPasskey(key: Passkey, signal: AbortSignal) {
  check(key.rpId === location.hostname && key.algorithm === -7);
  const challenge = random();
  const credential = await request(() =>
    navigator.credentials.get({
      signal,
      publicKey: {
        challenge,
        rpId: key.rpId,
        userVerification: 'required',
        allowCredentials: [
          {
            type: 'public-key',
            id: decode(key.id),
            transports: key.transports as AuthenticatorTransport[] | undefined,
          },
        ],
      },
    }),
  );
  check(credential && credential.id === key.id);
  const response = credential.response as AuthenticatorAssertionResponse;
  await validate(credential, challenge.buffer, 'webauthn.get', response.authenticatorData);
  check(response.userHandle === null || encode(response.userHandle) === key.handle);
  const publicKey = await crypto.subtle.importKey(
    'spki',
    decode(key.publicKey),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify'],
  );
  const auth = new Uint8Array(response.authenticatorData);
  const signed = new Uint8Array(auth.length + 32);
  signed.set(auth);
  signed.set(new Uint8Array(await hash(response.clientDataJSON)), auth.length);
  check(
    await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      publicKey,
      signatureBytes(response.signature),
      signed,
    ),
  );
}
