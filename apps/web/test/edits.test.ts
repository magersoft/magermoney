import { beforeEach, describe, expect, it } from 'vitest';
import { ApiError, NotSentError } from '@/shared/api/client';
import { errorKeyFor } from '@/shared/api/error-messages';
import { editOfNone, editOver, RecordChangedError, sendEdit } from '@/shared/api/edits';
import { madeBefore } from '@/shared/api/write-order';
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
    /* 200 was typed for dollars, and the question says so. */
    expect(e).toMatchObject({
      fields: ['targetAmount', 'currency'],
      mine: { targetAmount: '200', currency: 'USD' },
      now: { currency: 'EUR' },
    });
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

  /* A goal and an asset are deleted by a stamp, so the server still has the record. */
  it.each(['goals/1', 'assets/1'])('is not written on %s, deleted meanwhile', async (record) => {
    const api = server({ name: 'Car', targetAmount: '500', archivedAt: null });
    const seen = api.read();
    api.changes({ archivedAt: '2026-12-01T00:00:00.000Z' });
    const input = { name: 'Boat' };
    const e = await failure(sendEdit(editOver(record, seen, input), input, api.write));
    expect(e).toMatchObject({ status: 404, code: 'record_gone' });
    expect(errorKeyFor(e, 'x')).toBe('form.gone');
    expect(api.sent).toHaveLength(1);
    expect(api.read()).toMatchObject({ name: 'Car' });
  });

  it('is written on an account that has gone to the archive: it is still there', async () => {
    const api = server({ name: 'Cash', archivedAt: null });
    const seen = api.read();
    api.changes({ archivedAt: '2026-12-01T00:00:00.000Z' });
    const input = { name: 'Purse' };
    await sendEdit(editOver('accounts/1', seen, input), input, api.write);
    expect(api.read()).toMatchObject(input);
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

/**
 * A question is about a whole answer, not about one field of it (TASK-172): it shows
 * all that parts, and what is sent is what it shows. `mine` goes out when they keep
 * theirs, `rest` when they take the other one.
 */
describe('fields that are one answer', () => {
  type Row = Record<string, unknown>;
  const ask = async (record: string, row: Row, elsewhere: Row, input: Row) => {
    const api = server(row);
    const seen = api.read();
    api.changes(elsewhere);
    const e = await failure(sendEdit(editOver(record, seen, input), input, api.write));
    return { api, e: e as RecordChangedError | undefined };
  };

  /** Each pair of a group: one of it changed here, the other one elsewhere. */
  const expense = {
    amount: '10',
    currency: 'EUR',
    period: 'yearly',
    billingDay: 5,
    billingMonth: 3,
    note: null,
  };
  const card = { kind: 'card', cardType: 'debit', cardLast4: '1111', cardTier: 'Gold' };
  const noCard = { kind: 'cash', cardType: null, cardLast4: null, cardTier: null };
  it.each([
    [
      'a balance or an asset',
      { amount: '10', currency: 'USD' },
      { amount: '20' },
      { currency: 'EUR' },
    ],
    [
      'a goal',
      { targetAmount: '10', currency: 'USD' },
      { targetAmount: '20' },
      { currency: 'EUR' },
    ],
    [
      'a budget',
      { monthlyLimit: '10', currency: 'USD' },
      { monthlyLimit: '20' },
      { currency: 'EUR' },
    ],
    [
      'a source',
      { grossAmount: '10', currency: 'USD' },
      { grossAmount: '20' },
      { currency: 'EUR' },
    ],
    [
      'a price',
      { purchasePrice: '10', currency: 'USD' },
      { purchasePrice: '20' },
      { currency: 'EUR' },
    ],
    [
      'an expense by its period',
      expense,
      { amount: '20' },
      { period: 'monthly', billingMonth: null },
    ],
    [
      'a period by its amount',
      expense,
      { period: 'quarterly', billingMonth: null },
      { amount: '20' },
    ],
    [
      'a period by its currency',
      expense,
      { period: 'quarterly', billingMonth: null },
      { currency: 'USD' },
    ],
    ['a day by its month', expense, { billingDay: 6 }, { billingMonth: 4 }],
    [
      'a month by its period',
      expense,
      { billingMonth: 4 },
      { period: 'monthly', billingMonth: null },
    ],
    ['the type of a card', card, { cardType: 'credit' }, noCard],
    ['the number of a card', card, { cardLast4: '2222' }, noCard],
    ...['cardNetwork', 'cardTier', 'cardExpires'].map((field): [string, Row, Row, Row] => [
      `the ${field} of a card`,
      { kind: 'card', [field]: 'a' },
      { [field]: 'b' },
      { kind: 'cash' },
    ]),
  ])(
    '%s: both are shown, and «mine» sends what was in front of them',
    async (_, row, mine, there) => {
      const { api, e } = await ask('x/1', row, there, mine);
      expect(e).toBeInstanceOf(RecordChangedError);
      const now = { ...row, ...there } as Row;
      const theirs = { ...row, ...mine } as Row;
      const parts = Object.keys(row).filter((f) => now[f] !== theirs[f]);
      expect([...e!.fields].sort()).toEqual(parts.sort());
      expect(e!.mine).toEqual(Object.fromEntries(parts.map((f) => [f, theirs[f]])));
      expect(e!.rest).toEqual({});
      expect(api.read()).toMatchObject(there);
    },
  );

  it('a number of a card and another field of it are two answers', async () => {
    const input = { ...card, cardLast4: '2222' };
    const { api, e } = await ask('accounts/1', card, { cardTier: 'Black' }, input);
    expect(e).toBeUndefined();
    /* The form sends all of the card. The tier they did not touch is not theirs. */
    expect(api.read()).toMatchObject({ cardLast4: '2222', cardTier: 'Black' });
  });

  it('what has nothing to do with it is saved by either answer', async () => {
    const { e } = await ask('x/1', expense, { period: 'monthly' }, { amount: '20', note: 'mine' });
    expect(e!.rest).toEqual({ note: 'mine' });
    expect(e!.mine).toEqual({ amount: '20', period: 'yearly', note: 'mine' });
    expect(e!.fields).toEqual(['amount', 'period']);
  });

  it('a category is asked about by the name it is sent by', async () => {
    const { e } = await ask(
      'x/1',
      { categoryId: 'a' },
      { categoryId: 'b' },
      { categoryName: 'New' },
    );
    expect(e).toMatchObject({ mine: { categoryName: 'New' } });
    expect(e!.mine).not.toHaveProperty('categoryId');
  });

  describe('the currencies of the profile', () => {
    const row = { reportingCurrencies: ['USD', 'EUR'], defaultCurrency: 'USD' };
    it('the main one they did not touch stays as it is now', async () => {
      const { e } = await ask(
        'profile',
        row,
        { defaultCurrency: 'EUR' },
        { reportingCurrencies: ['USD', 'EUR', 'RUB'], defaultCurrency: 'USD' },
      );
      expect(e!.mine).toEqual({ reportingCurrencies: ['USD', 'EUR', 'RUB'] });
      expect(e!.fields.sort()).toEqual(['defaultCurrency', 'reportingCurrencies']);
    });
    it('and so does the list, where the main one they chose is in it', async () => {
      const { e } = await ask(
        'profile',
        row,
        { reportingCurrencies: ['USD', 'EUR', 'RUB'] },
        { defaultCurrency: 'EUR' },
      );
      expect(e!.mine).toEqual({ defaultCurrency: 'EUR' });
    });
    it('a list without the main one is not made', async () => {
      const { e } = await ask(
        'profile',
        row,
        { reportingCurrencies: ['USD'] },
        { defaultCurrency: 'EUR' },
      );
      expect(e!.mine).toEqual({ defaultCurrency: 'EUR', reportingCurrencies: ['USD', 'EUR'] });
    });
  });

  describe('a transfer', () => {
    const across = { amountSent: '100', amountReceived: '110', fee: null, note: null };
    const within = { amountSent: '100', amountReceived: '98', fee: '2', note: null };

    it.each([
      [{ amountSent: '101' }, { amountReceived: '118.5' }],
      [{ amountReceived: '111' }, { amountSent: '105' }],
    ])(
      'across two currencies shows both sides, and sends the one they changed',
      async (mine, there) => {
        const { e } = await ask('transfers/1', across, there, mine);
        expect(e!.fields).toEqual(['amountSent', 'amountReceived']);
        expect(e!.mine).toEqual(mine);
        expect(e!.rest).toEqual({});
      },
    );

    it('asks nothing when the other one has written the same side', async () => {
      const there = { amountSent: '101', amountReceived: '118.5' };
      const { api, e } = await ask('transfers/1', across, there, { amountSent: '101.00' });
      expect(e).toBeUndefined();
      expect(api.read()).toMatchObject(there);
    });

    it('does not pass the side they left alone off as theirs', async () => {
      const input = { amountSent: '101', amountReceived: '110' };
      const { e } = await ask('transfers/1', across, { amountReceived: '118.5' }, input);
      expect(e!.mine).toEqual({ amountSent: '101' });
    });

    it('within one currency is what was sent and the fee', async () => {
      const { e } = await ask(
        'transfers/1',
        within,
        { amountReceived: '95', fee: '5' },
        { amountSent: '200' },
      );
      expect(e!.fields).toEqual(['amountSent', 'fee']);
      expect(e!.mine).toEqual({ amountSent: '200', amountReceived: '195' });
    });

    it('a new fee is taken off what is sent now', async () => {
      const { e } = await ask(
        'transfers/1',
        within,
        { amountSent: '300', amountReceived: '298' },
        { amountSent: '100', amountReceived: '96' },
      );
      expect(e!.fields).toEqual(['amountSent', 'fee']);
      expect(e!.mine).toEqual({ amountSent: '300', amountReceived: '296' });
    });
  });

  describe('an inflow', () => {
    const crossed = {
      amount: '1000',
      currency: 'USD',
      accountId: 'eur',
      creditedAmount: '900',
      realisedRate: '0.9',
      note: null,
    };
    const loose = { ...crossed, accountId: 'usd', creditedAmount: '1000', realisedRate: null };

    it('moved elsewhere: the account is in the question, and what was credited is to be entered again', async () => {
      const { e } = await ask(
        'inflows/1',
        crossed,
        { accountId: 'rub', creditedAmount: '90000', realisedRate: '90' },
        { amount: '1100', creditedAmount: '900', note: 'mine' },
      );
      expect(e!.fields).toEqual(['amount', 'accountId', 'creditedAmount']);
      expect(e!.mine).toEqual({ amount: '1100', note: 'mine' });
      expect(e!.again).toEqual(['creditedAmount']);
      expect(e!.rest).toEqual({ note: 'mine' });
    });

    it('nor is a credited amount typed here for the other account', async () => {
      const { e } = await ask(
        'inflows/1',
        crossed,
        { accountId: 'usd', creditedAmount: '1000', realisedRate: null },
        { creditedAmount: '910' },
      );
      expect(e!.fields).toEqual(['accountId', 'creditedAmount']);
      expect(e!.mine).toEqual({});
      expect(e!.again).toEqual(['creditedAmount']);
    });

    it('credited anew on the same account: that one stays, unless it is what they changed', async () => {
      const there = { creditedAmount: '950', realisedRate: '0.95' };
      const typed = { amount: '1100', creditedAmount: '900' };
      const { e } = await ask('inflows/1', crossed, there, typed);
      expect(e!.fields).toEqual(['amount', 'creditedAmount']);
      expect(e!.mine).toEqual({ amount: '1100', creditedAmount: '950' });
      const both = await ask('inflows/2', crossed, there, { ...typed, creditedAmount: '990' });
      expect(both.e!.mine).toEqual({ amount: '1100', creditedAmount: '990' });
      expect(both.e!.again).toEqual([]);
    });

    it('moved here and changed there shows the amount as well', async () => {
      const { e } = await ask(
        'inflows/1',
        crossed,
        { amount: '2000', creditedAmount: '1800' },
        { accountId: 'rub', creditedAmount: '90000' },
      );
      expect(e!.fields).toEqual(['amount', 'accountId', 'creditedAmount']);
      expect(e!.mine).toEqual({ accountId: 'rub', creditedAmount: '90000' });
    });

    it('in one currency has no credited amount to speak of', async () => {
      const { e } = await ask(
        'inflows/1',
        loose,
        { amount: '2000', creditedAmount: '2000' },
        { amount: '1100' },
      );
      expect(e!.fields).toEqual(['amount']);
      expect(e!.mine).toEqual({ amount: '1100' });
    });
  });

  it('a value put back by hand over a newer one is asked about', async () => {
    const { e } = await ask('b/1', { comment: 'A' }, { comment: 'B' }, { comment: 'A' });
    expect(e).toMatchObject({ mine: { comment: 'A' }, fields: ['comment'] });
  });
});

describe('an edit the server would not take', () => {
  it('does not stand over one made before it', async () => {
    const api = server({ name: 'Main', note: null });
    const seen = api.read();
    const first = editOver('a/1', seen, { name: 'First' });
    const second = editOver('a/1', seen, { name: 'Second' });
    await failure(
      sendEdit(second, { name: 'Second' }, () => Promise.reject(new ApiError(422, 'x', 'x'))),
    );
    api.changes({ note: 'theirs' });
    await sendEdit(first, { name: 'First' }, api.write);
    expect(api.read()).toMatchObject({ name: 'First', note: 'theirs' });
  });
});

describe('the order of their own edits', () => {
  it('holds with the clock put back, when an earlier one waits on the device', async () => {
    const api = server({ amount: '100' });
    const seen = api.read();
    const stored = JSON.parse(JSON.stringify(editOver('b/1', seen, { amount: '200' })));
    stored.at += 3_600_000;
    await clearClientCaches();
    madeBefore(stored.at);
    const next = editOver('b/1', { ...seen, amount: '200' } as object, { amount: '300' })!;
    expect(next.at).toBeGreaterThan(stored.at);
    await sendEdit(stored, { amount: '200' }, api.write);
    await sendEdit(next, { amount: '300' }, api.write);
    expect(api.read().amount).toBe('300');
  });
});

it('asks before marking a source separate over a new primary designation', async () => {
  const api = server({ separate: false, isPrimary: false, defaultAccountId: null });
  const seen = api.read();
  api.changes({ isPrimary: true });
  const input = { separate: true, isPrimary: false, defaultAccountId: null };
  const e = await failure(sendEdit(editOver('income-sources/1', seen, input), input, api.write));
  expect(e).toBeInstanceOf(RecordChangedError);
});

it('does not rebase a payday cutoff onto a different schedule', async () => {
  const api = server({ payDays: [7, 22], paidThrough: null });
  const seen = api.read();
  api.changes({ payDays: [5, 22] });
  const input = { paidThrough: '2027-01-22' };
  const e = await failure(sendEdit(editOver('income-sources/2', seen, input), input, api.write));
  expect(e).toBeInstanceOf(RecordChangedError);
});
