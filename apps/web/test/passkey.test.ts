// @vitest-environment node
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { err, ok, type Result } from 'neverthrow';
import { afterEach, expect, it, vi } from 'vitest';
import { createDeviceLock } from '@/modules/device-lock';
import { createPrivacy, recordOf, type PrivacyStorage } from '@/shared/privacy';

const session = { owner: 'owner', sessionId: 'session' };
const code = '012345';
const other = '123456';
const origin = 'https://local.test:5206';
const hash = (data: string | Buffer) => createHash('sha256').update(data).digest();
const bytes = (data: Uint8Array) => new Uint8Array(data).buffer;
const encode = (data: BufferSource) => Buffer.from(data as ArrayBuffer).toString('base64url');

function success<T>(result: Result<T, unknown>) {
  if (result.isErr()) throw new Error('Expected success');
  return result.value;
}

function authenticator() {
  const keys = new Map<string, { handle: ArrayBuffer; signData(data: Buffer): Buffer }>();
  const challenges = new Set<string>();
  function client(type: string, challenge: BufferSource) {
    challenges.add(encode(challenge));
    return Buffer.from(
      JSON.stringify({ type, challenge: encode(challenge), origin, crossOrigin: false }),
    );
  }
  const header = (flags: number) =>
    Buffer.concat([hash('local.test'), Buffer.from([flags, 0, 0, 0, 0])]);
  const create = vi.fn(
    async ({ publicKey: options }: { publicKey: PublicKeyCredentialCreationOptions }) => {
      const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
      const rawId = bytes(randomBytes(32));
      const id = encode(rawId);
      keys.set(id, {
        handle: options.user.id as ArrayBuffer,
        signData: (data) => sign('sha256', data, privateKey),
      });
      const auth = Buffer.concat([
        header(0x45),
        Buffer.alloc(16),
        Buffer.from([0, 32]),
        Buffer.from(rawId),
        Buffer.from([0xa0]),
      ]);
      return {
        type: 'public-key',
        id,
        rawId,
        response: {
          clientDataJSON: bytes(client('webauthn.create', options.challenge)),
          getPublicKey: () => bytes(publicKey.export({ format: 'der', type: 'spki' })),
          getPublicKeyAlgorithm: () => -7,
          getAuthenticatorData: () => bytes(auth),
        },
      };
    },
  );
  const get = vi.fn(
    async ({ publicKey: options }: { publicKey: PublicKeyCredentialRequestOptions }) => {
      const rawId = options.allowCredentials![0]!.id;
      const id = encode(rawId);
      const key = keys.get(id)!;
      const json = client('webauthn.get', options.challenge);
      const auth = header(5);
      return {
        type: 'public-key',
        id,
        rawId,
        response: {
          clientDataJSON: bytes(json),
          authenticatorData: bytes(auth),
          userHandle: key.handle,
          signature: bytes(key.signData(Buffer.concat([auth, hash(json)]))),
        },
      };
    },
  );
  vi.stubGlobal('navigator', { credentials: { create, get } });
  vi.stubGlobal('location', new URL(origin));
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('PublicKeyCredential', {
    isUserVerifyingPlatformAuthenticatorAvailable: async () => true,
  });
  vi.stubGlobal(
    'AuthenticatorAttestationResponse',
    class {
      getPublicKey() {}
      getPublicKeyAlgorithm() {}
      getAuthenticatorData() {}
    },
  );
  return { create, get, challenges };
}

async function setup() {
  const derive = crypto.subtle.deriveBits.bind(crypto.subtle);
  vi.spyOn(crypto.subtle, 'deriveBits').mockImplementation((params, key, length) =>
    derive({ ...(params as Pbkdf2Params), iterations: 1 }, key, length),
  );
  const provider = authenticator();
  let row: unknown;
  const storage: PrivacyStorage = {
    async get() {
      return structuredClone(row);
    },
    async update(_key, change) {
      row = structuredClone(change(structuredClone(row)));
    },
  };
  async function tab() {
    const read = vi.fn(async () => session);
    const send = vi.fn();
    const privacy = createPrivacy(storage, send, read);
    await privacy.setSession(session);
    const pin = createDeviceLock(privacy, storage);
    const passkeys = await pin.passkeys();
    return { privacy, pin, read, send, passkeys };
  }
  const a = await tab();
  expect(await a.pin.enroll(code, code)).toEqual(ok(undefined));
  const prepare = async () => success(await a.passkeys.prepare(code));
  const trial = async () => success(await (await prepare())());
  const enroll = async () => success(await (await trial())());
  return {
    ...a,
    ...provider,
    storage,
    tab,
    prepare,
    trial,
    enroll,
    record: () => recordOf(session.owner, row),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('requires a fresh PIN, verifies a trial before storing only public data and opens on a new challenge', async () => {
  const { privacy, pin, passkeys, trial, record, create, get, challenges } = await setup();
  expect(await passkeys.supported()).toBe(true);
  expect(privacy.hasPasskey.value).toBe(false);
  success(await pin.unlock(code));
  expect(await passkeys.prepare(other)).toEqual(err('wrong'));
  expect(create).not.toHaveBeenCalled();
  const confirm = await trial();
  expect(get).not.toHaveBeenCalled();
  expect(record().binding?.passkey).toBeUndefined();
  expect(record().revision).toBe(1);
  success(await confirm());
  expect(privacy.hasPasskey.value).toBe(true);
  expect(privacy.covered.value).toBe(true);
  expect(record().revision).toBe(2);
  expect(Object.keys(record().binding!.passkey!).sort()).toEqual([
    'algorithm',
    'handle',
    'id',
    'publicKey',
    'rpId',
  ]);
  const options = create.mock.calls[0]![0].publicKey;
  expect(options.rp.id).toBe('local.test');
  expect(options.user.name).toBe('Magermoney');
  expect(options.user.id.byteLength).toBe(32);
  expect(options.authenticatorSelection?.userVerification).toBe('required');
  expect(options.attestation).toBe('none');
  expect(get.mock.calls[0]![0].publicKey.userVerification).toBe('required');
  success(await passkeys.unlock());
  expect(privacy.covered.value).toBe(false);
  expect(challenges.size).toBe(3);
});
