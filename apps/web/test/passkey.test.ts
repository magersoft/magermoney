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

it('rotates on a new handle, revokes peers and removes with a new PIN check even without WebAuthn', async () => {
  const { pin, passkeys, privacy, tab, send, enroll, record, prepare } = await setup();
  await enroll();
  const peer = await tab();
  success(await peer.passkeys.unlock());
  success(await passkeys.unlock());
  const old = record().binding!.passkey!;
  expect(await passkeys.prepare(other)).toEqual(err('wrong'));
  const start = await prepare();
  const test = success(await start());
  expect(await start()).toEqual(err('stale'));
  expect(record().binding!.passkey?.id === old.id).toBe(true);
  success(await test());
  expect(await test()).toEqual(err('stale'));
  expect(record().binding!.passkey?.handle === old.handle).toBe(false);
  expect(record().binding!.passkey?.id === old.id).toBe(false);
  expect(record().revision).toBe(3);
  peer.privacy.receive(send.mock.calls.at(-1)![0]);
  expect(peer.privacy.covered.value).toBe(true);
  expect(privacy.covered.value).toBe(true);
  success(await passkeys.unlock());
  vi.stubGlobal('PublicKeyCredential', undefined);
  expect(await passkeys.remove(other)).toEqual(err('wrong'));
  expect(privacy.hasPasskey.value).toBe(true);
  success(await passkeys.remove(code));
  expect(privacy.hasPasskey.value).toBe(false);
  expect(record().revision).toBe(4);
  expect(record().binding).not.toHaveProperty('passkey');
  expect(privacy.covered.value).toBe(true);
  expect(await passkeys.unlock()).toEqual(err('missing'));
  success(await pin.unlock(code));
});

it('requires a fresh assertion to change a forgotten PIN, preserving the key and lock on failed writes', async () => {
  const { passkeys, pin, record, storage, get, enroll, privacy } = await setup();
  await enroll();
  const id = record().binding!.passkey!.id;
  expect(await passkeys.changePin('123', '123')).toEqual(err('invalid'));
  expect(await passkeys.changePin(other, code)).toEqual(err('mismatch'));
  get.mockRejectedValueOnce(new DOMException('private', 'NotAllowedError'));
  expect(await passkeys.changePin(other, other)).toEqual(err('cancelled'));
  vi.spyOn(storage, 'update').mockRejectedValueOnce(new Error('private'));
  expect(await passkeys.changePin(other, other)).toEqual(err('unavailable'));
  expect(record().revision).toBe(2);
  expect(privacy.covered.value).toBe(true);
  success(await pin.unlock(code));
  success(await passkeys.changePin(other, other));
  expect(record().binding!.passkey!.id === id).toBe(true);
  expect(privacy.covered.value).toBe(true);
  expect(await pin.unlock(code)).toEqual(err('wrong'));
  success(await pin.unlock(other));
  success(await passkeys.unlock());
});

it('expires an unused PIN confirmation even when the tab started locked', async () => {
  const { prepare, create } = await setup();
  const start = await prepare();
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 300_001);
  expect(await start()).toEqual(err('stale'));
  expect(create).not.toHaveBeenCalled();
});
