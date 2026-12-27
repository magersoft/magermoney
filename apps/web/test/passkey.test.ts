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
  // Mutate BEFORE signing so a valid signature cannot mask a missing policy check.
  const input = {
    client: {} as Record<string, unknown>,
    rp: 'local.test',
    flags: 5,
    handle: 'original',
    algorithm: -7,
    wrongId: false,
    inconsistentId: false,
    missingAT: false,
    wrongKey: false,
    badDer: false,
  };
  function client(type: string, challenge: BufferSource) {
    challenges.add(encode(challenge));
    return Buffer.from(
      JSON.stringify({
        type,
        challenge: encode(challenge),
        origin,
        crossOrigin: false,
        ...input.client,
      }),
    );
  }
  const header = (flags: number) =>
    Buffer.concat([hash(input.rp), Buffer.from([flags | input.flags, 0, 0, 0, 0])]);
  const create = vi.fn(
    async ({
      publicKey: options,
    }: {
      publicKey: PublicKeyCredentialCreationOptions;
      signal?: AbortSignal;
    }) => {
      const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
      const rawId = bytes(randomBytes(32));
      const id = encode(rawId);
      keys.set(id, {
        handle: options.user.id as ArrayBuffer,
        signData: (data) => sign('sha256', data, privateKey),
      });
      const auth = Buffer.concat([
        header(input.missingAT ? 0 : 0x40),
        Buffer.alloc(16),
        Buffer.from([0, 32]),
        input.wrongId ? randomBytes(32) : Buffer.from(rawId),
        Buffer.from([0xa0]),
      ]);
      return {
        type: 'public-key',
        id,
        rawId: input.inconsistentId ? bytes(randomBytes(32)) : rawId,
        response: {
          clientDataJSON: bytes(client('webauthn.create', options.challenge)),
          getPublicKey: () => bytes(publicKey.export({ format: 'der', type: 'spki' })),
          getPublicKeyAlgorithm: () => input.algorithm,
          getAuthenticatorData: () => bytes(auth),
        },
      };
    },
  );
  const get = vi.fn(
    async ({
      publicKey: options,
    }: {
      publicKey: PublicKeyCredentialRequestOptions;
      signal?: AbortSignal;
    }) => {
      const rawId = options.allowCredentials![0]!.id;
      const id = encode(rawId);
      const key = keys.get(id)!;
      const json = client('webauthn.get', options.challenge);
      const auth = header(0);
      const signature = key.signData(Buffer.concat([auth, hash(json)]));
      if (input.wrongKey) signature[signature.length - 1] = signature[signature.length - 1]! ^ 1;
      if (input.badDer) signature[0] = 0;
      const returned = input.wrongId ? bytes(randomBytes(32)) : rawId;
      return {
        type: 'public-key',
        id: encode(returned),
        rawId: input.inconsistentId ? bytes(randomBytes(32)) : returned,
        response: {
          clientDataJSON: bytes(json),
          authenticatorData: bytes(auth),
          userHandle:
            input.handle === 'null'
              ? null
              : input.handle === 'other'
                ? bytes(randomBytes(32))
                : key.handle,
          signature: bytes(signature),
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
  return { create, get, challenges, input };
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

const invalid = [
  ['wrong type', { client: { type: 'other' } }],
  ['wrong challenge', { client: { challenge: 'other' } }],
  ['wrong port', { client: { origin: 'https://local.test' } }],
  ['cross-origin ceremony', { client: { crossOrigin: true } }],
  ['top origin', { client: { topOrigin: origin } }],
  ['wrong RP hash', { rp: 'other.test' }],
  ['no user presence', { flags: 4 }],
  ['no user verification', { flags: 1 }],
  ['invalid backup flags', { flags: 21 }],
  ['wrong credential', { wrongId: true }],
  ['inconsistent rawId', { inconsistentId: true }],
] as const;

it.each([
  ...invalid,
  ['missing AT', { missingAT: true }] as const,
  ['wrong algorithm', { algorithm: -257 }] as const,
])('refuses registration with %s', async (_, override) => {
  const { prepare, input, get, pin, record } = await setup();
  const start = await prepare();
  Object.assign(input, override);
  expect(await start()).toEqual(err('rejected'));
  expect(get).not.toHaveBeenCalled();
  expect(record().revision).toBe(1);
  success(await pin.unlock(code));
});

it.each([
  ...invalid,
  ['unexpected AT', { flags: 69 }] as const,
  ['foreign handle', { handle: 'other' }] as const,
  ['invalid signature', { wrongKey: true }] as const,
  ['malformed DER', { badDer: true }] as const,
])('rejects assertion with %s at trial and unlock', async (_, override) => {
  const { enroll, trial, input, passkeys, privacy, record, pin } = await setup();
  await enroll();
  const test = await trial();
  Object.assign(input, override);
  expect(await test()).toEqual(err('rejected'));
  expect(record().revision).toBe(2);
  expect(await passkeys.unlock()).toEqual(err('rejected'));
  expect(record().binding?.failures).toBe(0);
  expect(privacy.covered.value).toBe(true);
  success(await pin.unlock(code));
});

it('refuses reuse of a valid trial in this tab, another tab and a different action', async () => {
  const { enroll, get, passkeys, tab, privacy, input } = await setup();
  await enroll();
  const assertion = await get.mock.results[0]!.value;
  get
    .mockResolvedValueOnce(assertion)
    .mockResolvedValueOnce(assertion)
    .mockResolvedValueOnce(assertion);
  expect(await passkeys.unlock()).toEqual(err('rejected'));
  expect(await (await tab()).passkeys.unlock()).toEqual(err('rejected'));
  expect(await passkeys.changePin(other, other)).toEqual(err('rejected'));
  expect(privacy.covered.value).toBe(true);
  input.handle = 'null';
  success(await passkeys.unlock());
});

it.each([
  'cancel',
  'background',
  'new session',
  'missed owner change',
  'lock signal',
  'missed lock',
] as const)('discards a signed result after %s', async (reason) => {
  const { enroll, get, read, privacy, tab, passkeys } = await setup();
  await enroll();
  const peer = await tab();
  const realGet = get.getMockImplementation()!;
  get.mockImplementationOnce(async (options) => {
    const response = await realGet(options);
    if (reason === 'cancel') privacy.cancel();
    if (reason === 'background') privacy.background();
    if (reason === 'new session') await privacy.setSession({ ...session, sessionId: 'new' });
    if (reason === 'missed owner change') read.mockResolvedValue({ ...session, owner: 'other' });
    if (reason === 'lock signal') privacy.receive({ owner: session.owner, kind: 'lock' });
    if (reason === 'missed lock') expect(await peer.privacy.lockNow()).toBe(true);
    return response;
  });
  expect((await passkeys.unlock()).isErr()).toBe(true);
  expect(privacy.covered.value).toBe(true);
});

it('does not install a pending key after cancellation or an unseen change in another tab', async () => {
  const { trial, privacy, tab, record } = await setup();
  const late = await trial();
  privacy.cancel();
  expect(await late()).toEqual(err('stale'));
  const missed = await trial();
  success(await (await tab()).pin.change(code, other, other));
  expect(await missed()).toEqual(err('stale'));
  expect(record().binding?.passkey).toBeUndefined();
});

it('shares the PIN cooldown but allows passkey unlock and resets attempts on success', async () => {
  const { enroll, tab, pin, passkeys, record, get } = await setup();
  await enroll();
  const peer = await tab();
  for (let i = 0; i < 5; i++) expect((await peer.pin.unlock(other)).isErr()).toBe(true);
  expect(success(await pin.remaining())).toBeGreaterThan(0);
  const retryAt = record().binding!.retryAt;
  get.mockRejectedValueOnce(new DOMException('private', 'AbortError'));
  expect(await passkeys.unlock()).toEqual(err('cancelled'));
  expect(record().binding!.retryAt).toBe(retryAt);
  expect((await passkeys.prepare(code)).isErr()).toBe(true);
  success(await passkeys.unlock());
  expect(success(await peer.pin.remaining())).toBe(0);
  expect(record().binding!.failures).toBe(0);
  success(await peer.pin.unlock(code));
});

it.each(['cancel', 'offline', 'missing', 'unsupported', 'insecure', 'write failure'] as const)(
  'keeps PIN usable after %s without leaking provider details or consuming an attempt',
  async (reason) => {
    const { enroll, passkeys, pin, record, privacy, get, storage } = await setup();
    await enroll();
    expect(await pin.unlock(other)).toEqual(err('wrong'));
    const secret = record().binding!.passkey!.id;
    const logs = [vi.spyOn(console, 'log'), vi.spyOn(console, 'error'), vi.spyOn(console, 'warn')];
    if (reason === 'cancel') get.mockRejectedValueOnce(new DOMException(secret, 'NotAllowedError'));
    if (reason === 'offline') get.mockRejectedValueOnce(new DOMException(secret, 'NetworkError'));
    if (reason === 'missing') get.mockRejectedValueOnce(new DOMException(secret, 'NotFoundError'));
    if (reason === 'unsupported') vi.stubGlobal('PublicKeyCredential', undefined);
    if (reason === 'insecure') vi.stubGlobal('isSecureContext', false);
    if (reason === 'write failure')
      vi.spyOn(storage, 'update').mockRejectedValueOnce(new Error(secret));
    if (reason === 'unsupported' || reason === 'insecure')
      expect(await passkeys.supported()).toBe(false);
    const result = await passkeys.unlock();
    expect(result.isErr()).toBe(true);
    expect(JSON.stringify(result).includes(secret)).toBe(false);
    expect(logs.every((log) => !log.mock.calls.length)).toBe(true);
    expect(privacy.covered.value).toBe(true);
    expect(record().binding!.failures).toBe(1);
    success(await pin.unlock(code));
  },
);

it('keeps the previous credential working if the provider cancels or the final write aborts', async () => {
  const { passkeys, enroll, prepare, trial, storage, create, record } = await setup();
  await enroll();
  const old = record().binding!.passkey!;
  const start = await prepare();
  create.mockRejectedValueOnce(new DOMException('private', 'AbortError'));
  expect(await start()).toEqual(err('cancelled'));
  const test = await trial();
  const update = storage.update;
  vi.spyOn(storage, 'update')
    .mockImplementationOnce(async (owner, change) => {
      change(await storage.get(owner));
      throw new Error('transaction aborted');
    })
    .mockImplementation(update);
  expect(await test()).toEqual(err('unavailable'));
  expect(record().revision).toBe(2);
  expect(record().binding!.passkey!.id === old.id).toBe(true);
  success(await passkeys.unlock());
});

it('leaves the shared pause in place when the session changed without notification', async () => {
  const { pin, passkeys, privacy, enroll, record, read } = await setup();
  await enroll();
  for (let n = 0; n < 5; n++) expect((await pin.unlock(other)).isErr()).toBe(true);
  const retryAt = record().binding!.retryAt;
  expect(retryAt).toBeGreaterThan(0);
  read.mockResolvedValue({ ...session, sessionId: 'replacement' });
  expect(await passkeys.unlock()).toEqual(err('stale'));
  expect(privacy.covered.value).toBe(true);
  expect(record().binding!.retryAt).toBe(retryAt);
});

it('reports a missing credential separately when the provider discloses it', async () => {
  const { get, passkeys, enroll, pin } = await setup();
  await enroll();
  get.mockRejectedValueOnce(new DOMException('private', 'NotFoundError'));
  expect(await passkeys.unlock()).toEqual(err('missing'));
  success(await pin.unlock(code));
});

it('preserves the passkey on PIN rotation and drops both credentials when disabled', async () => {
  const { pin, passkeys, enroll, privacy, record } = await setup();
  await enroll();
  success(await pin.change(code, other, other));
  success(await passkeys.unlock());
  success(await pin.disable(other));
  expect(privacy.hasPasskey.value).toBe(false);
  expect(record().binding).toBeNull();
});

it.each(['rpId', 'publicKey', 'transports'] as const)(
  'rejects changed %s without a new revision on the final read',
  async (field) => {
    const { passkeys, enroll, storage, privacy } = await setup();
    await enroll();
    const update = storage.update;
    storage.update = async (owner, change) => {
      await update(owner, change);
      await update(owner, (raw) => {
        const row = recordOf(owner, raw);
        const key = row.binding!.passkey!;
        if (field === 'transports') key.transports = ['internal'];
        else if (field === 'publicKey') key.publicKey = 'A'.repeat(122);
        else key.rpId = 'other.test';
        return row;
      });
    };
    expect(await passkeys.unlock()).toEqual(err('unavailable'));
    expect(privacy.failed.value).toBe(true);
    expect(privacy.covered.value).toBe(true);
  },
);

// A focus event calls resume synchronously. Hold its IndexedDB read until after
// the credential response so the race doesn't depend on machine speed.
function holdRead(storage: PrivacyStorage) {
  const started = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  const get = storage.get;
  vi.spyOn(storage, 'get').mockImplementationOnce(async (owner) => {
    started.resolve();
    await gate.promise;
    return get(owner);
  });
  return { started: started.promise, release: () => gate.resolve() };
}

it.each(['passkey', 'PIN'] as const)(
  'starts %s on first tap and waits for focus before writing',
  async (method) => {
    const { privacy, passkeys, pin, enroll, storage, get } = await setup();
    await enroll();
    get.mockClear();
    const hold = holdRead(storage);
    const write = vi.spyOn(storage, 'update');
    const focus = privacy.resume();
    const opening = method === 'PIN' ? pin.unlock(code) : passkeys.unlock();
    if (method === 'passkey') expect(get).toHaveBeenCalledTimes(1);
    await hold.started;
    expect(privacy.covered.value).toBe(true);
    expect(write).not.toHaveBeenCalled();
    hold.release();
    await focus;
    expect(await opening).toEqual(ok(undefined));
    expect(privacy.covered.value).toBe(false);
  },
);

it.each(['create', 'get'] as const)(
  'keeps the result when focus returns during %s',
  async (method) => {
    const { privacy, passkeys, prepare, enroll, create, get, storage } = await setup();
    if (method === 'get') await enroll();
    const start = method === 'get' ? passkeys.unlock : await prepare();
    const hold = holdRead(storage);
    const realCreate = create.getMockImplementation()!;
    const realGet = get.getMockImplementation()!;
    create.mockImplementationOnce((options) => {
      void privacy.resume();
      return realCreate(options);
    });
    get.mockImplementationOnce((options) => {
      void privacy.resume();
      return realGet(options);
    });
    const pending = start();
    await hold.started;
    const write = vi.spyOn(storage, 'update');
    const result = await Promise.race([
      pending,
      new Promise<undefined>((resolve) => setTimeout(resolve, 20)),
    ]);
    expect(write).not.toHaveBeenCalled();
    expect(privacy.covered.value).toBe(true);
    hold.release();
    if (method === 'get') expect(result).toBeUndefined();
    expect((await pending).isOk()).toBe(true);
  },
);

it.each(['PIN', 'passkey'] as const)(
  'waits for the newest focus during the final %s read',
  async (method) => {
    const { privacy, pin, passkeys, enroll, storage } = await setup();
    await enroll();
    const update = storage.update;
    let hold: ReturnType<typeof holdRead>;
    const focused = Promise.withResolvers<void>();
    vi.spyOn(storage, 'update').mockImplementationOnce(async (...args) => {
      await update(...args);
      const get = storage.get;
      vi.spyOn(storage, 'get').mockImplementationOnce(async (owner) => {
        const raw = await get(owner);
        hold = holdRead(storage);
        void privacy.resume();
        await hold.started;
        focused.resolve();
        return raw;
      });
    });
    const result = method === 'PIN' ? pin.unlock(code) : passkeys.unlock();
    await focused.promise;
    expect(privacy.covered.value).toBe(true);
    hold!.release();
    expect(await result).toEqual(ok(undefined));
    expect(privacy.covered.value).toBe(false);
  },
);

it.each(['same', 'new session', 'new revision'] as const)(
  'rechecks focus that arrives as IndexedDB starts the write (%s)',
  async (change) => {
    const { privacy, passkeys, enroll, storage, read, tab, pin, record } = await setup();
    await enroll();
    expect(await pin.unlock(other)).toEqual(err('wrong'));
    const peer = await tab();
    const update = storage.update;
    vi.spyOn(storage, 'update').mockImplementationOnce(async (owner, mutate) => {
      if (change === 'new revision') await peer.privacy.lockNow();
      if (change === 'new session') read.mockResolvedValueOnce({ ...session, sessionId: 'later' });
      void privacy.resume();
      await update(owner, mutate);
    });
    const result = await passkeys.unlock();
    expect(result).toEqual(change === 'same' ? ok(undefined) : err('stale'));
    expect(privacy.covered.value).toBe(change !== 'same');
    expect(record().binding!.failures).toBe(change === 'same' ? 0 : 1);
  },
);

it.each([
  'OperationError',
  'InvalidStateError',
  'ConstraintError',
  'UnknownError',
  'SecurityError',
  'NetworkError',
  'TimeoutError',
])('distinguishes provider %s from storage failure', async (name) => {
  const { enroll, passkeys, storage, get, create, prepare } = await setup();
  const start = await prepare();
  create.mockRejectedValueOnce(new DOMException('private', name));
  expect(await start()).toEqual(err('provider-unavailable'));
  await enroll();
  get.mockRejectedValueOnce(new DOMException('private', name));
  expect(await passkeys.unlock()).toEqual(err('provider-unavailable'));
  vi.spyOn(storage, 'update').mockRejectedValueOnce(new DOMException('private', name));
  expect(await passkeys.unlock()).toEqual(err('unavailable'));
});

it.each(['PIN', 'passkey'] as const)(
  'reports the current %s failure after a failed manual lock',
  async (method) => {
    const { privacy, pin, enroll, passkeys, storage, get } = await setup();
    await enroll();
    success(await passkeys.unlock());
    vi.spyOn(storage, 'update').mockRejectedValueOnce(new Error('disk'));
    expect(await privacy.lockNow()).toBe(false);
    expect(privacy.failed.value).toBe(true);
    get.mockRejectedValueOnce(new DOMException('private', 'NotAllowedError'));
    if (method === 'PIN') expect(await pin.unlock(other)).toEqual(err('wrong'));
    else expect(await passkeys.unlock()).toEqual(err('cancelled'));
    expect(privacy.covered.value).toBe(true);
  },
);

it('retains the transports reported by the provider for the trial and future tabs', async () => {
  const { create, get, tab, enroll } = await setup();
  const original = create.getMockImplementation()!;
  create.mockImplementationOnce(async (options) => {
    const created = await original(options);
    return {
      ...created,
      response: { ...created.response, getTransports: () => ['internal', 'hybrid'] },
    };
  });
  await enroll();
  success(await (await tab()).passkeys.unlock());
  expect(
    get.mock.calls.map(([options]) => options.publicKey.allowCredentials?.[0]?.transports),
  ).toEqual([
    ['internal', 'hybrid'],
    ['internal', 'hybrid'],
  ]);
});

it.each(['create', 'trial', 'unlock', 'change PIN'] as const)(
  'cancel aborts a pending %s request',
  async (operation) => {
    const { privacy, passkeys, prepare, trial, enroll, create, get } = await setup();
    const pending = (options: { signal?: AbortSignal }) =>
      new Promise<never>((_, reject) => {
        if (!options.signal) return reject(new Error('no signal'));
        options.signal.addEventListener('abort', () =>
          reject(new DOMException('closed', 'AbortError')),
        );
      });
    if (operation === 'unlock' || operation === 'change PIN') await enroll();
    const start =
      operation === 'create'
        ? await prepare()
        : operation === 'trial'
          ? await trial()
          : operation === 'unlock'
            ? passkeys.unlock
            : () => passkeys.changePin(other, other);
    if (operation === 'create') create.mockImplementationOnce(pending);
    else get.mockImplementationOnce(pending);
    const result = start();
    privacy.cancel();
    expect(await result).toEqual(err('cancelled'));
    expect(privacy.covered.value).toBe(true);
  },
);

it.each(['install', 'change PIN'] as const)(
  'rechecks the session before committing %s',
  async (operation) => {
    const { enroll, passkeys, trial, read, privacy, record, pin } = await setup();
    await enroll();
    const confirm =
      operation === 'install' ? await trial() : () => passkeys.changePin(other, other);
    read.mockResolvedValue({ ...session, sessionId: 'replacement' });
    expect(await confirm()).toEqual(err('stale'));
    expect(privacy.covered.value).toBe(true);
    expect(record().revision).toBe(2);
    success(await pin.unlock(code));
  },
);

it.each(['install', 'unlock'] as const)(
  'rejects %s expiring inside the transaction',
  async (operation) => {
    const { storage, enroll, passkeys, trial, record, pin, privacy } = await setup();
    await enroll();
    expect(await pin.unlock(other)).toEqual(err('wrong'));
    const confirm = operation === 'install' ? await trial() : passkeys.unlock;
    const update = storage.update;
    vi.spyOn(storage, 'update').mockImplementationOnce((owner, change) =>
      update(owner, (raw) => {
        vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 300_001);
        return change(raw);
      }),
    );
    expect(await confirm()).toEqual(err('stale'));
    expect(privacy.covered.value).toBe(true);
    expect(record().revision).toBe(2);
    expect(record().binding!.failures).toBe(1);
  },
);

it('does not offer a trial when the PIN confirmation expires during create', async () => {
  const { prepare, create, record } = await setup();
  const start = await prepare();
  const original = create.getMockImplementation()!;
  create.mockImplementationOnce(async (options) => {
    const created = await original(options);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 300_001);
    return created;
  });
  expect(await start()).toEqual(err('stale'));
  expect(record().revision).toBe(1);
});
