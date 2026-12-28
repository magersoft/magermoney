import { beforeEach, describe, expect, it } from 'vitest';
import { ApiError, NotSentError } from '@/shared/api/client';
import { editOfNone, editOver, RecordChangedError, sendEdit } from '@/shared/api/edits';
import { clearClientCaches } from '@/shared/cache/client-caches';

/** A record on a server that compares versions, as the API does. */
function server(record: Record<string, unknown>) {
  let version = 0;
  const row = { ...record, version: 'v0' } as Record<string, unknown> & { version: string };
  const sent: { input: object; version: string | undefined }[] = [];
  const set = (input: object) => {
    Object.assign(row, input, { version: `v${++version}` });
  };
  return {
    sent,
    read: () => ({ ...row }),
    /** Somebody else, on another device. */
    changes: set,
    write: async (input: object, over: string | undefined) => {
      sent.push({ input, version: over });
      if (over !== undefined && over !== row.version) {
        const same = Object.entries(input).every(([k, v]) => row[k] === v);
        if (same) return { ...row };
        throw new ApiError(409, 'record_changed', 'x', undefined, undefined, undefined, { ...row });
      }
      set(input);
      return { ...row };
    },
  };
}
const failure = (run: Promise<unknown>) =>
  run.then(
    () => undefined,
    (e: unknown) => e,
  );

beforeEach(async () => {
  await clearClientCaches();
});

describe('an edit over the version the person saw', () => {
  it('is refused when somebody else has changed the same field, and says what it is now', async () => {
    const api = server({ amount: '100', note: null });
    const seen = api.read();
    api.changes({ amount: '300' });

    const e = await failure(
      sendEdit(editOver('b/1', seen, { amount: '200' }), { amount: '200' }, api.write),
    );

    expect(e).toBeInstanceOf(RecordChangedError);
    expect(e).toMatchObject({
      fields: ['amount'],
      mine: { amount: '200' },
      now: { amount: '300' },
    });
    expect(api.read().amount).toBe('300');
  });

  it('goes over a change of another field, and both stay', async () => {
    const api = server({ amount: '100', note: null });
    const seen = api.read();
    api.changes({ note: 'theirs' });
    await sendEdit(editOver('b/1', seen, { amount: '200' }), { amount: '200' }, api.write);
    expect(api.read()).toMatchObject({ amount: '200', note: 'theirs' });
  });

  it('does not write an amount in a currency it was not seen in', async () => {
    const api = server({ targetAmount: '100', currency: 'USD' });
    const seen = api.read();
    api.changes({ currency: 'EUR' });
    const input = { targetAmount: '200' };
    const e = await failure(sendEdit(editOver('g/1', seen, input), input, api.write));
    expect(e).toMatchObject({ fields: ['targetAmount'], now: { currency: 'EUR' } });
  });

  it('writes what is left of it when one of its fields already reads so', async () => {
    const api = server({ name: 'Car', note: null, icon: null });
    const seen = api.read();
    api.changes({ name: 'Bike' });
    const input = { name: 'Bike', note: 'mine' };
    await sendEdit(editOver('g/1', seen, input), input, api.write);
    expect(api.sent.at(-1)!.input).toEqual({ note: 'mine' });
    expect(api.read()).toMatchObject({ name: 'Bike', note: 'mine' });
  });

  it('goes without a version where the server has none', async () => {
    const api = server({ amount: '100' });
    const stamp = editOver('b/1', { ...api.read(), version: undefined }, { amount: '200' });
    expect(stamp).toBeUndefined();
    await sendEdit(stamp, { amount: '200' }, api.write);
    expect(api.sent).toEqual([{ input: { amount: '200' }, version: undefined }]);
  });

  it('passes any other refusal on', async () => {
    const api = server({ amount: '100' });
    const refusal = new ApiError(409, 'entry_not_latest', 'x');
    const e = await failure(
      sendEdit(editOver('b/1', api.read(), { amount: '1' }), { amount: '1' }, () =>
        Promise.reject(refusal),
      ),
    );
    expect(e).toBe(refusal);
  });

  it('gives up on a record that changes under every try', async () => {
    const api = server({ amount: '100', note: null });
    const input = { amount: '200' };
    let n = 0;
    const e = await failure(
      sendEdit(editOver('b/1', api.read(), input), input, (mine, version) => {
        api.changes({ note: String(++n) });
        return api.write(mine, version);
      }),
    );
    expect(e).toBeInstanceOf(RecordChangedError);
    expect(n).toBe(3);
  });

  it('for a day with no manual rate is refused when there is one now', async () => {
    const api = server({ value: '1.3' });
    const input = { value: '1.1' };
    const stamp = editOfNone('r/1', input);
    expect(stamp?.base).toBe('none');
    const e = await failure(sendEdit(stamp, input, api.write));
    expect(e).toMatchObject({ fields: ['value'], now: { value: '1.3' } });
  });
});

describe("the person's own edits", () => {
  it('arrive one after another over the version they were all made over', async () => {
    const api = server({ targetAmount: '500', currency: 'USD', name: 'Car' });
    const seen = api.read();
    const inputs = [{ targetAmount: '600' }, { targetAmount: '700' }, { name: 'Bike' }];
    const stamps = inputs.map((input) => editOver('g/1', seen, input));
    for (const [i, input] of inputs.entries()) await sendEdit(stamps[i], input, api.write);
    expect(api.read()).toMatchObject({ targetAmount: '700', name: 'Bike' });
    /* Nothing was refused on the way: the version is handed on. */
    expect(api.sent.map((s) => s.version)).toEqual(['v0', 'v1', 'v2']);
  });

  it('do not carry a later one over a field somebody else has changed in between', async () => {
    const api = server({ targetAmount: '500', name: 'Car' });
    const seen = api.read();
    const first = editOver('g/1', seen, { name: 'Bike' });
    const second = editOver('g/1', seen, { targetAmount: '700' });
    api.changes({ targetAmount: '600' });
    await sendEdit(first, { name: 'Bike' }, api.write);
    const e = await failure(sendEdit(second, { targetAmount: '700' }, api.write));
    expect(e).toMatchObject({ fields: ['targetAmount'], now: { targetAmount: '600' } });
    expect(api.read()).toMatchObject({ targetAmount: '600', name: 'Bike' });
  });

  it('are not asked about when a later one is there already', async () => {
    const api = server({ name: 'Main' });
    const seen = api.read();
    const first = editOver('a/1', seen, { name: 'First' });
    const second = editOver('a/1', seen, { name: 'Second' });
    await sendEdit(second, { name: 'Second' }, api.write);
    /* The one made before it comes after it: it is over, and nothing is written. */
    expect(await sendEdit(first, { name: 'First' }, api.write)).toMatchObject({ name: 'Second' });
    expect(api.read().name).toBe('Second');
  });

  it('go on after one whose answer was lost, saved or not', async () => {
    for (const saved of [true, false]) {
      const api = server({ targetAmount: '500' });
      const record = `g/${saved}`;
      const seen = api.read();
      const lost = editOver(record, seen, { targetAmount: '600' });
      const e = await failure(
        sendEdit(lost, { targetAmount: '600' }, async (input, version) => {
          if (saved) await api.write(input, version);
          throw saved ? new TypeError('lost') : new NotSentError();
        }),
      );
      expect(e).toBeInstanceOf(TypeError);
      const next = editOver(record, seen, { targetAmount: '700' });
      await sendEdit(next, { targetAmount: '700' }, api.write);
      expect(api.read().targetAmount).toBe('700');
    }
  });

  it('are saved again after a lost answer without a question', async () => {
    const api = server({ amount: '100' });
    const stamp = editOver('b/1', api.read(), { amount: '200' });
    await sendEdit(stamp, { amount: '200' }, api.write);
    expect(await sendEdit(stamp, { amount: '200' }, api.write)).toMatchObject({ amount: '200' });
    expect(api.read().version).toBe('v1');
  });

  it('that wait on the device know each other after a restart', async () => {
    const api = server({ amount: '100', note: null });
    const seen = api.read();
    const first = editOver('b/1', seen, { amount: '200' });
    const second = editOver('b/1', seen, { amount: '300' });
    const stored = JSON.parse(JSON.stringify([first, second])) as (typeof first)[];
    await clearClientCaches(); // nothing of this tab is left
    await sendEdit(stored[0], { amount: '200' }, api.write);
    await clearClientCaches();
    await sendEdit(stored[1], { amount: '300' }, api.write);
    expect(api.read().amount).toBe('300');
  });

  it('that was refused is not what the record is taken to have been', async () => {
    const api = server({ amount: '100' });
    const seen = api.read();
    await failure(
      sendEdit(editOver('b/1', seen, { amount: '200' }), { amount: '200' }, () =>
        Promise.reject(new ApiError(400, 'x', 'x')),
      ),
    );
    api.changes({ amount: '200' }); // the same amount, by somebody else
    const e = await failure(
      sendEdit(editOver('b/1', seen, { amount: '300' }), { amount: '300' }, api.write),
    );
    expect(e).toBeInstanceOf(RecordChangedError);
  });

  it('takes what the server worked out from an earlier one for their own', async () => {
    const api = server({ amountSent: '100', amountReceived: '100' });
    const seen = api.read();
    const first = editOver('t/1', seen, { amountSent: '200' });
    const second = editOver('t/1', seen, { amountSent: '300' });
    await sendEdit(first, { amountSent: '200' }, (input, version) =>
      api.write({ ...input, amountReceived: '200' }, version),
    );
    api.changes({ note: 'theirs' });
    await sendEdit(second, { amountSent: '300' }, api.write);
    expect(api.read().amountSent).toBe('300');
  });
});
