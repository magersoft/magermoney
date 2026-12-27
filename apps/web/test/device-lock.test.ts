// @vitest-environment node
import { pbkdf2Sync } from 'node:crypto';
import { err, ok } from 'neverthrow';
import { afterEach, expect, it, vi } from 'vitest';
import { createDeviceLock } from '@/modules/device-lock';
import { createPrivacy, recordOf, type PrivacyStorage } from '@/shared/privacy';

const session = { owner: 'owner', sessionId: 'session' };
const code = '012345';
const other = '123456';

function device() {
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
    return { privacy, pin: createDeviceLock(privacy, storage), read, send };
  }
  return { tab, storage, record: () => recordOf(session.owner, row) };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('enrols only matching six-digit strings and persists just a salted Web Crypto verifier', async () => {
  const { tab, record } = device();
  const { pin, privacy } = await tab();
  for (const invalid of ['', '12345', '0123456', '12345a', '１２３４５６', '123456\n'])
    expect(await pin.enroll(invalid, invalid)).toEqual(err('invalid'));
  expect(await pin.enroll(code, other)).toEqual(err('mismatch'));
  expect(record().binding).toBeNull();

  expect(await pin.enroll(code, code)).toEqual(ok(undefined));
  expect(privacy.locked.value).toBe(true);
  const binding = record().binding!;
  const salt = (binding.pin as { salt: Uint8Array }).salt;
  expect(salt).toBeInstanceOf(Uint8Array);
  expect(salt.byteLength).toBe(16);
  expect(binding).toEqual({
    pin: {
      version: 1,
      iterations: 600_000,
      salt,
      digest: new Uint8Array(pbkdf2Sync(code, salt, 600_000, 32, 'sha256')),
    },
    failures: 0,
    retryAt: 0,
  });
  expect(await pin.enroll(other, other)).toEqual(err('stale'));
});

it('fails closed without Web Crypto and sanitizes provider exceptions', async () => {
  const { tab, record } = device();
  const { pin } = await tab();
  vi.stubGlobal('crypto', undefined);
  expect(await pin.enroll(code, code)).toEqual(err('unavailable'));
  vi.stubGlobal('crypto', {
    getRandomValues() {
      throw new Error(code);
    },
  });
  expect(await pin.enroll(code, code)).toEqual(err('unavailable'));
  expect(record().binding).toBeNull();
});
