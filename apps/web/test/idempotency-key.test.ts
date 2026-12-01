import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/shared/api/client.js';
import { idempotencyHeaders, intentKey } from '../src/shared/api/idempotency.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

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
