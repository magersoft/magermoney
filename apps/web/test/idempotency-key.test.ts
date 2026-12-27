import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { createApp } from 'vue';
import { describe, expect, it } from 'vitest';
import { ApiError, OwnerNotSignedInError } from '../src/shared/api/client.js';
import { idempotencyHeaders, SavedBeforeError, useIntent } from '../src/shared/api/idempotency.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** A form's intent, in an app of its own unless one is given. */
function intentKey(client = new QueryClient()) {
  const app = createApp({}).use(VueQueryPlugin, { queryClient: client });
  const { send } = app.runWithContext(() => useIntent<object>('a record'));
  return { send: <T>(write: (key: string) => Promise<T>) => send({}, write) };
}

/** Sends through the intent and returns the key the write was given, whatever became of it. */
async function keyOf(intent: ReturnType<typeof intentKey>, outcome: 'ok' | Error): Promise<string> {
  let seen = '';
  await intent
    .send(async (key) => {
      seen = key;
      if (outcome !== 'ok') throw outcome;
      return 'sent';
    })
    .catch(() => undefined);
  return seen;
}

describe('one Idempotency-Key per intent', () => {
  it('is a UUID', async () => {
    expect(await keyOf(intentKey(), 'ok')).toMatch(UUID);
  });

  it('keeps the key when the write may have landed: the answer was lost on the network', async () => {
    const intent = intentKey();
    const lost = await keyOf(intent, new TypeError('Failed to fetch'));
    const again = await keyOf(intent, 'ok');
    expect(again).toBe(lost);
  });

  it('starts a new intent once the write went through', async () => {
    const intent = intentKey();
    const first = await keyOf(intent, 'ok');
    const second = await keyOf(intent, 'ok');
    expect(second).not.toBe(first);
  });

  it('starts a new intent once the server answered with a refusal, which wrote nothing', async () => {
    const intent = intentKey();
    const refused = await keyOf(intent, new ApiError(400, 'recorded_in_future', 'no'));
    const again = await keyOf(intent, 'ok');
    expect(again).not.toBe(refused);
  });

  /* The server may have written it: a gateway gave up waiting, or the answer broke off on the way. */
  it.each([
    ['a gateway that gave up', new ApiError(504, 'UNKNOWN', 'Gateway Timeout')],
    ['a failure of the server', new ApiError(500, 'internal', 'no')],
    ['a gateway that would not let it through', new ApiError(403, 'UNKNOWN', 'Forbidden')],
    ['a refusal that broke off on the way', new ApiError(422, 'UNKNOWN', 'no')],
    ['an answer that cannot be read', new ApiError(201, 'MALFORMED_RESPONSE', 'no')],
    ['the first try still being written', new ApiError(409, 'idempotency_key_in_progress', 'no')],
  ])('keeps the key after %s', async (_what, error) => {
    const intent = intentKey();
    const first = await keyOf(intent, error);
    expect(await keyOf(intent, 'ok')).toBe(first);
  });

  /* TASK-152: pressed again as it is, the button would write the changed values as a second record. */
  it('keeps the key of a write already saved with other values until the person asks for another', async () => {
    const intent = intentKey();
    const saved = { id: '11111111-1111-4111-8111-111111111111' };
    const refusal = new ApiError(422, 'idempotency_key_reused', 'no', undefined, undefined, saved);
    const lost = await keyOf(intent, new TypeError('Failed to fetch'));
    expect(await keyOf(intent, refusal)).toBe(lost);
    expect(await keyOf(intent, refusal)).toBe(lost);

    const told = await intent.send(() => Promise.reject(refusal)).catch((e: unknown) => e);
    expect(told).toBeInstanceOf(SavedBeforeError);
    expect((told as SavedBeforeError).saved).toEqual(saved);
    (told as SavedBeforeError).settle();
    expect(await keyOf(intent, 'ok')).not.toBe(lost);
  });

  /* Turned away at the door, the repeat says nothing of what became of the first try. */
  it.each([
    ['a lost session', new ApiError(401, 'unauthorized', 'no')],
    ['too many requests', new ApiError(429, 'UNKNOWN', 'no')],
    ['a token that is not its owner’s', new OwnerNotSignedInError()],
  ])('keeps the key of a lost write through %s', async (_what, error) => {
    const intent = intentKey();
    const lost = await keyOf(intent, new TypeError('Failed to fetch'));
    expect(await keyOf(intent, error)).toBe(lost);
    expect(await keyOf(intent, 'ok')).toBe(lost);
  });

  it('passes the outcome through untouched', async () => {
    const intent = intentKey();
    await expect(intent.send(async () => 'parked')).resolves.toBe('parked');
    const lost = new TypeError('Failed to fetch');
    await expect(
      intent.send(async () => {
        throw lost;
      }),
    ).rejects.toBe(lost);
  });

  it('keeps two intents apart', async () => {
    expect(await keyOf(intentKey(), 'ok')).not.toBe(await keyOf(intentKey(), 'ok'));
  });
});

describe('the header a create carries', () => {
  it('names the key, and is empty for a write that has none', () => {
    expect(idempotencyHeaders('k')).toEqual({ 'idempotency-key': 'k' });
    expect(idempotencyHeaders(undefined)).toEqual({});
  });
});
