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
  const { salt } = binding.pin;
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
  expect(await pin.unlock(code)).toEqual(ok(undefined));
  expect(privacy.covered.value).toBe(false);
});

it('fails closed without Web Crypto and sanitizes provider exceptions', async () => {
  const { tab, record } = device();
  const { pin } = await tab();
  expect(pin.supported()).toBe(true);
  const subtle = crypto.subtle;
  vi.stubGlobal('crypto', undefined);
  expect(pin.supported()).toBe(false);
  expect(await pin.enroll(code, code)).toEqual(err('crypto-unavailable'));
  vi.stubGlobal('crypto', {
    subtle,
    getRandomValues() {
      throw new Error(code);
    },
  });
  expect(await pin.enroll(code, code)).toEqual(err('unavailable'));
  expect(record().binding).toBeNull();
});

// Keep production parameters at the call site. Only the test provider does less work.
async function enrolled() {
  const derive = crypto.subtle.deriveBits.bind(crypto.subtle);
  const calls = vi
    .spyOn(crypto.subtle, 'deriveBits')
    .mockImplementation((params, key, length) =>
      derive({ ...(params as Pbkdf2Params), iterations: 1 }, key, length),
    );
  const d = device();
  const a = await d.tab();
  expect(await a.pin.enroll(code, code)).toEqual(ok(undefined));
  return { ...d, ...a, calls };
}

it('shares every fifth failure, including simultaneous attempts, through the exact deadline', async () => {
  let time = 100;
  vi.spyOn(performance, 'now').mockImplementation(() => time);
  vi.spyOn(Date, 'now').mockImplementation(() => 10_000_000 + time);
  const { pin, tab, calls } = await enrolled();
  const b = await tab();
  for (let cycle = 0; cycle < 2; cycle++) {
    for (let i = 0; i < 3; i++) expect(await pin.unlock(other)).toEqual(err('wrong'));
    const pair = await Promise.all([pin.unlock(other), b.pin.unlock(other)]);
    expect(pair).toContainEqual(err('wrong'));
    expect(pair).toContainEqual(err({ retryAfterMs: 30_000 }));
    calls.mockClear();
    time += 15_000;
    const fresh = await tab();
    expect(await fresh.pin.remaining()).toEqual(ok(15_000));
    time += 14_999;
    expect(await fresh.pin.unlock(code)).toEqual(err({ retryAfterMs: 1 }));
    expect(calls).not.toHaveBeenCalled();
    expect(fresh.privacy.covered.value).toBe(true);
    time++;
    expect(await pin.remaining()).toEqual(ok(0));
  }
  expect(await pin.unlock(other)).toEqual(err('wrong'));
  expect(await pin.unlock(code)).toEqual(ok(undefined));
  expect(b.privacy.covered.value).toBe(true);
  for (let i = 0; i < 4; i++) expect(await b.pin.unlock(other)).toEqual(err('wrong'));
});

it('rejects a correct result in flight when a peer starts the pause', async () => {
  const { tab, pin, calls, privacy } = await enrolled();
  const b = await tab();
  for (let i = 0; i < 4; i++) await pin.unlock(other);
  const hold = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const derive = calls.getMockImplementation()!;
  calls.mockImplementationOnce(async (...args) => {
    started.resolve();
    await hold.promise;
    return derive(...args);
  });
  const result = pin.unlock(code);
  await started.promise;
  expect(await b.pin.unlock(other)).toEqual(err({ retryAfterMs: 30_000 }));
  hold.resolve();
  expect(await result).toEqual(err({ retryAfterMs: expect.any(Number) }));
  expect(privacy.locked.value).toBe(true);
});

it('rejects unreadable bindings, unsupported costs and a missing provider without granting access', async () => {
  const { pin, record, privacy } = await enrolled();
  const binding = record().binding!;
  const valid = binding.pin;
  for (const patch of [
    { version: 2 },
    { iterations: 599_999 },
    { iterations: 600_000.5 },
    { iterations: 1_200_001 },
    { iterations: '600000' },
    { salt: new Uint8Array(1) },
    { digest: [] },
  ]) {
    Object.assign(binding, { pin: { ...valid, ...patch } });
    expect(await pin.unlock(code)).toEqual(err('unavailable'));
    expect(privacy.failed.value).toBe(true);
    binding.pin = valid;
    await privacy.resume();
    expect(privacy.failed.value).toBe(false);
  }
  binding.failures = -1;
  expect(await pin.unlock(code)).toEqual(err('unavailable'));
  binding.failures = 0;
  await privacy.resume();
  vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues });
  expect(pin.supported()).toBe(false);
  expect(await pin.unlock(code)).toEqual(err('crypto-unavailable'));
  expect(privacy.covered.value).toBe(true);
});

it('requires a fresh check for each change, preserves other fields and revokes both tabs', async () => {
  const { pin, privacy, tab, record, send } = await enrolled();
  const peer = await tab();
  expect(await pin.unlock(code)).toEqual(ok(undefined));
  expect(await peer.pin.unlock(code)).toEqual(ok(undefined));
  await privacy.saveMask(true);
  privacy.revealHere();
  expect(privacy.masked.value).toBe(false);
  const old = record().binding!;
  old.passkey = { label: 'fixture' };
  expect(await pin.change(other, other, other)).toEqual(err('wrong'));
  expect(await pin.disable(other)).toEqual(err('wrong'));
  expect(await pin.change(code, other, code)).toEqual(err('mismatch'));
  expect(await pin.change(code, 'short', 'short')).toEqual(err('invalid'));
  expect(record().binding?.failures).toBe(2);

  expect(await pin.change(code, other, other)).toEqual(ok(undefined));
  expect(record().binding?.passkey).toEqual(old.passkey);
  expect(record().binding!.pin.salt).not.toEqual(old.pin.salt);
  expect(record().revision).toBe(2);
  expect(privacy.locked.value).toBe(true);
  expect(send).toHaveBeenLastCalledWith({ owner: session.owner, kind: 'lock', revision: 2 });
  peer.privacy.receive(send.mock.calls.at(-1)![0]);
  expect(peer.privacy.covered.value).toBe(true);
  expect(await pin.unlock(code)).toEqual(err('wrong'));
  expect(await pin.unlock(other)).toEqual(ok(undefined));
  expect(privacy.masked.value).toBe(true);
  expect(await pin.disable(code)).toEqual(err('wrong'));
  expect(await pin.disable(other)).toEqual(ok(undefined));
  expect(record()).toMatchObject({ binding: null, hidden: true, revision: 3 });
  expect(privacy.enabled.value).toBe(false);
  expect(send).toHaveBeenLastCalledWith({ owner: session.owner, kind: 'lock', revision: 3 });
  expect(await pin.unlock(other)).toEqual(err('stale'));
});

it.each(['change', 'disable'] as const)(
  'keeps the previous PIN on an aborted %s transaction',
  async (action) => {
    const { pin, privacy, record, storage, send } = await enrolled();
    const before = structuredClone(record());
    send.mockClear();
    const write = vi.spyOn(storage, 'update').mockImplementationOnce(async (owner, change) => {
      change(await storage.get(owner));
      throw new Error(code); // abort after the updater returned, before commit
    });
    const result = await (action === 'change' ? pin.change(code, other, other) : pin.disable(code));
    expect(result).toEqual(err('unavailable'));
    expect(write).toHaveBeenCalledTimes(1);
    expect(record()).toEqual(before);
    expect(send).not.toHaveBeenCalled();
    expect(privacy.locked.value).toBe(true);
    expect(await pin.unlock(code)).toEqual(ok(undefined));
  },
);

it('ignores a cancelled operation, a missed session switch and a missed peer revision', async () => {
  const { pin, privacy, tab, record, read } = await enrolled();
  const pending = pin.change(code, other, other);
  privacy.cancel();
  expect(await pending).toEqual(err('stale'));
  read.mockResolvedValueOnce({ ...session, sessionId: 'new' });
  expect(await pin.disable(code)).toEqual(err('stale'));
  expect(record().revision).toBe(1);
  const peer = await tab();
  expect(await peer.pin.change(code, other, other)).toEqual(ok(undefined));
  expect(await pin.disable(code)).toEqual(err('stale'));
  expect(record().revision).toBe(2);
  expect(await peer.pin.unlock(other)).toEqual(ok(undefined));
});

it('counts wrong confirmations toward the same pause and never replaces on a crypto failure', async () => {
  const { pin, calls } = await enrolled();
  const derive = calls.getMockImplementation()!;
  calls.mockImplementationOnce(derive).mockRejectedValueOnce(new Error(other));
  expect(await pin.change(code, other, other)).toEqual(err('unavailable'));
  expect(await pin.unlock(code)).toEqual(ok(undefined));
  for (let i = 0; i < 4; i++) expect(await pin.disable(other)).toEqual(err('wrong'));
  expect(await pin.change(other, other, other)).toEqual(err({ retryAfterMs: 30_000 }));
  expect(await pin.disable(code)).toEqual(err({ retryAfterMs: expect.any(Number) }));
});

it('stays closed if the stored verifier changes during a check even without a new revision', async () => {
  const { pin, record, privacy, calls } = await enrolled();
  const derive = calls.getMockImplementation()!;
  calls.mockImplementationOnce(async (...args) => {
    const verifier = record().binding!.pin;
    verifier.digest[0] = verifier.digest[0]! ^ 1;
    return derive(...args);
  });
  expect(await pin.unlock(code)).toEqual(err('unavailable'));
  expect(privacy.locked.value).toBe(true);
});

it('bounds a backward wall clock shift once across reloads', async () => {
  let time = 3_600_000;
  vi.spyOn(Date, 'now').mockImplementation(() => time);
  const { pin, tab } = await enrolled();
  for (let i = 0; i < 5; i++) await pin.unlock(other);
  time = 0;
  expect(await (await tab()).pin.remaining()).toEqual(ok(30_000));
  time = 29_999;
  expect(await (await tab()).pin.remaining()).toEqual(ok(1));
  time++;
  expect(await pin.unlock(code)).toEqual(ok(undefined));
});

it('rejects damage between the counter commit and the final unlock read', async () => {
  const { pin, privacy, storage, record } = await enrolled();
  const update = storage.update;
  vi.spyOn(storage, 'update').mockImplementationOnce(async (...args) => {
    await update(...args);
    Object.assign(record().binding!, { pin: null });
  });
  expect(await pin.unlock(code)).toEqual(err('unavailable'));
  expect(privacy.covered.value).toBe(true);
  expect(privacy.failed.value).toBe(true);
});

it('revokes a warm grant on corrupt resume and requires a fresh check after retry', async () => {
  const { pin, privacy, tab, record } = await enrolled();
  expect(await pin.unlock(code)).toEqual(ok(undefined));
  expect(privacy.covered.value).toBe(false);
  privacy.background();
  const binding = record().binding!;
  const valid = binding.pin;
  Object.assign(binding, { pin: null });
  await privacy.resume();
  expect(privacy.covered.value).toBe(true);
  expect(privacy.failed.value).toBe(true);
  const cold = await tab();
  expect(cold.privacy.failed.value).toBe(true);
  expect(cold.privacy.covered.value).toBe(true);
  binding.pin = valid;
  await privacy.resume();
  expect(privacy.failed.value).toBe(false);
  expect(privacy.covered.value).toBe(true);
  expect(await pin.unlock(code)).toEqual(ok(undefined));
  expect(privacy.covered.value).toBe(false);
});

it.each(['change', 'disable', 'remaining', 'unlock'] as const)(
  'closes open settings when %s detects a damaged binding',
  async (action) => {
    const { pin, privacy, record, storage } = await enrolled();
    expect(await pin.unlock(code)).toEqual(ok(undefined));
    expect(privacy.covered.value).toBe(false);
    const write = vi.spyOn(storage, 'update');
    Object.assign(record().binding!, { pin: null });
    const result = await (action === 'change'
      ? pin.change(code, other, other)
      : action === 'remaining'
        ? pin.remaining()
        : pin[action](code));
    expect(result).toEqual(err('unavailable'));
    expect(privacy.covered.value).toBe(true);
    expect(privacy.failed.value).toBe(true);
    expect(write).not.toHaveBeenCalled();
  },
);

it('rejects a changed verifier under the same revision even when its shape is valid', async () => {
  const { pin, privacy, record } = await enrolled();
  expect(await pin.unlock(code)).toEqual(ok(undefined));
  privacy.background();
  const { salt } = record().binding!.pin;
  salt[0] = salt[0]! ^ 1;
  await privacy.resume();
  expect(privacy.covered.value).toBe(true);
  expect(privacy.failed.value).toBe(true);
});

it('does not disclose a result if the attempt counter cannot be committed', async () => {
  const { pin, privacy, storage, record } = await enrolled();
  for (let i = 0; i < 4; i++) await pin.unlock(other);
  for (const input of [code, other]) {
    vi.spyOn(storage, 'update').mockRejectedValueOnce(new Error(input));
    expect(await pin.unlock(input)).toEqual(err('unavailable'));
    expect(record().binding!.failures).toBe(4);
    expect(privacy.covered.value).toBe(true);
  }
  expect(await pin.unlock(other)).toEqual(err({ retryAfterMs: 30_000 }));
});

it('reports a failed post-commit read without rolling back a saved change', async () => {
  const { pin, privacy, storage } = await enrolled();
  const update = storage.update;
  vi.spyOn(storage, 'update').mockImplementationOnce(async (...args) => {
    await update(...args);
    vi.spyOn(storage, 'get').mockRejectedValueOnce(new Error('read'));
  });
  expect(await pin.change(code, other, other)).toEqual(ok(undefined));
  expect(privacy.covered.value).toBe(true);
  expect(privacy.failed.value).toBe(true);
  await privacy.resume();
  expect(await pin.unlock(other)).toEqual(ok(undefined));
});

it('keeps the pause on reload after the old document slept through ten minutes', async () => {
  let wall = 1_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => wall);
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => wall - 600_000);
  const { pin, tab } = await enrolled();
  for (let i = 0; i < 5; i++) await pin.unlock(other);
  clock.mockImplementation(() => wall);
  const fresh = await tab();
  expect(await fresh.pin.unlock(code)).toEqual(err({ retryAfterMs: 30_000 }));
  wall += 30_000;
  expect(await fresh.pin.unlock(code)).toEqual(ok(undefined));
});

it('a tab with a lagging monotonic clock cannot shorten another tab’s pause', async () => {
  let wall = 1_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => wall);
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => wall);
  const { pin, tab, calls } = await enrolled();
  const fresh = await tab();
  calls.mockClear();
  for (let round = 0; round < 10; round++) {
    wall++;
    clock.mockImplementation(() => wall);
    for (let i = 0; i < 5; i++) await fresh.pin.unlock(other);
    clock.mockImplementation(() => wall - 600_000);
    expect(await pin.remaining()).toEqual(ok(30_000 - round));
  }
  expect(calls).toHaveBeenCalledTimes(5);
});

it('retains an observed pause in this tab if the wall clock jumps forward', async () => {
  const wall = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
  const clock = vi.spyOn(performance, 'now').mockReturnValue(100);
  const { pin } = await enrolled();
  for (let i = 0; i < 5; i++) await pin.unlock(other);
  wall.mockReturnValue(10_000_000);
  clock.mockReturnValue(30_099);
  expect(await pin.unlock(code)).toEqual(err({ retryAfterMs: 1 }));
  clock.mockReturnValue(30_100);
  expect(await pin.unlock(code)).toEqual(ok(undefined));
});

it('rejects enrolment after a missed session replacement', async () => {
  const { tab, storage } = device();
  const { pin, read } = await tab();
  read.mockResolvedValue({ ...session, sessionId: 'later' });
  expect(await pin.enroll(code, code)).toEqual(err('stale'));
  expect(await storage.get(session.owner)).toBeUndefined();
});

it('does not commit a change cancelled just as the transaction starts', async () => {
  const { pin, privacy, record, storage } = await enrolled();
  const before = structuredClone(record());
  const update = storage.update;
  vi.spyOn(storage, 'update').mockImplementationOnce((owner, change) =>
    update(owner, (raw) => {
      privacy.cancel();
      return change(raw);
    }),
  );
  expect(await pin.change(code, other, other)).toEqual(err('stale'));
  expect(record()).toEqual(before);
});

it('rejects a correct PIN when the final session check fails', async () => {
  const { pin, privacy, read } = await enrolled();
  read.mockRejectedValueOnce(new Error('read'));
  expect(await pin.unlock(code)).toEqual(err('unavailable'));
  expect(privacy.covered.value).toBe(true);
});

it.each([
  { failures: 5 },
  { failures: 1.5 },
  { failures: NaN },
  { failures: '3' },
  { failures: undefined },
  { retryAt: NaN },
  { retryAt: Infinity },
  { retryAt: -1 },
  { retryAt: '0' },
  { failures: 2, retryAt: 9 },
  { pin: undefined },
])('closes the screen on invalid counters or binding %o', async (patch) => {
  const { pin, privacy, record } = await enrolled();
  expect(await pin.unlock(code)).toEqual(ok(undefined));
  privacy.background();
  Object.assign(record().binding!, patch);
  await privacy.resume();
  expect(privacy.failed.value).toBe(true);
  expect(privacy.covered.value).toBe(true);
  expect((await pin.unlock(code)).isErr()).toBe(true);
  await privacy.resume();
  expect(privacy.covered.value).toBe(true);
});

it('keeps the PIN out of console messages, stored records, signals and results', async () => {
  const seen: unknown[] = [];
  for (const name of ['log', 'warn', 'error', 'info', 'debug'] as const)
    vi.spyOn(console, name).mockImplementation((...args) => {
      seen.push(args);
    });
  const { pin, record, send } = await enrolled();
  seen.push(record());
  for (const run of [
    () => pin.unlock(code),
    () => pin.change(other, code, code),
    () => pin.change(code, other, other),
    () => pin.unlock(other),
    () => pin.disable(other),
  ])
    seen.push(await run(), record());
  seen.push(send.mock.calls);
  const text = JSON.stringify(seen, (_key, v) =>
    v instanceof Uint8Array ? String.fromCharCode(...v) : v,
  );
  for (const input of [code, other]) expect(text.includes(input)).toBe(false);
});

it('checks an existing verifier at its stored cost, independent of the enrolment default', async () => {
  const { tab, storage } = device();
  const salt = new Uint8Array(16);
  const iterations = 600_001;
  const digest = new Uint8Array(pbkdf2Sync(code, salt, iterations, 32, 'sha256'));
  await storage.update(session.owner, () => ({
    ...recordOf(session.owner, undefined),
    revision: 1,
    binding: { pin: { version: 1, iterations, salt, digest }, failures: 0, retryAt: 0 },
  }));
  const { pin } = await tab();
  expect(await pin.unlock(code)).toEqual(ok(undefined));
});

it('refuses a change of only the work factor under the same revision', async () => {
  const { pin, record, privacy } = await enrolled();
  expect(await pin.unlock(code)).toEqual(ok(undefined));
  Object.assign(record().binding!.pin, { iterations: 1_200_000 });
  await privacy.resume();
  expect(privacy.failed.value).toBe(true);
  expect(privacy.covered.value).toBe(true);
});
