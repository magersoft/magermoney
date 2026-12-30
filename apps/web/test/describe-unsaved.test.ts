import { describe, expect, it } from 'vitest';
import type { UnsavedWrite } from '../src/shared/api/unsaved-writes.js';
import {
  describeUnsaved,
  namedBy,
  type UnsavedLookups,
} from '../src/modules/unsaved/application/describe-unsaved.js';

const OWNER = '99999999-9999-4999-8999-999999999999';
const ALFA = '11111111-1111-4111-8111-111111111111';
const WISE = '33333333-3333-4333-8333-333333333333';
const GONE = '77777777-7777-4777-8777-777777777777';
const SALARY = '66666666-6666-4666-8666-666666666666';
const ENTRY = '44444444-4444-4444-8444-444444444444';
const TRANSFER = '55555555-5555-4555-8555-555555555555';
const KEY = '0f8d3c1e-5b7a-4c2d-9e6f-1a2b3c4d5e6f';

/** The server has answered: what is not in the lists is gone. */
const lookups: UnsavedLookups = {
  accounts: {
    list: [
      { id: ALFA, name: 'Альфа', currency: 'RUB' },
      { id: WISE, name: 'Wise', currency: 'EUR' },
    ],
    gone: (id) => ![ALFA, WISE].includes(id),
  },
  sources: {
    list: [{ id: SALARY, name: 'Зарплата', currency: 'USD' }],
    gone: (id) => id !== SALARY,
  },
};
/** The same lists, saved on the device, before the server has said anything. */
const old: UnsavedLookups = {
  accounts: { ...lookups.accounts, gone: () => false },
  sources: { ...lookups.sources, gone: () => false },
};

/** A write as the watch keeps it; the variables are the samples in `parked-writes.json`. */
const unsaved = (
  mutationKey: string[],
  variables: unknown,
  reason: Pick<UnsavedWrite, 'status' | 'code'> = { status: 404, code: 'NOT_FOUND' },
): UnsavedWrite => ({
  id: 'w1',
  mutationKey,
  variables,
  ...reason,
  madeAt: 1_796_318_153_339,
  refusedAt: 1_796_318_160_000,
});

const balanceInput = { amount: '1520.40', recordedAt: '2026-12-01T09:30:00.000Z', note: null };
const recordBalance = (account: string) =>
  unsaved(['accounts', 'record-balance'], {
    ownerId: OWNER,
    id: account,
    input: balanceInput,
    idempotencyKey: KEY,
  });
const transferInput = (to: string) => ({
  fromAccountId: ALFA,
  toAccountId: to,
  amountSent: '250',
  amountReceived: '2.5',
});
const inflowInput = { incomeSourceId: SALARY, amount: '3000', receivedOn: '2026-12-01' };

describe('an unsaved write, as the list tells it', () => {
  it('names a balance by its account, in that account’s currency, and offers its form', () => {
    expect(describeUnsaved(recordBalance(ALFA), lookups)).toEqual({
      id: 'w1',
      kind: 'balance-record',
      subject: 'Альфа',
      subjectGone: false,
      amount: { value: '1520.40', currency: 'RUB' },
      madeAt: 1_796_318_153_339,
      reasonKey: 'unsaved.reason.notFound',
      canRetry: true,
      fix: { form: 'balance', accountId: ALFA, draft: balanceInput, key: KEY },
    });
  });

  it('says a balance’s account is gone, and has no form to put it in', () => {
    expect(describeUnsaved(recordBalance(GONE), lookups)).toMatchObject({
      subject: null,
      subjectGone: true,
      amount: null,
      canRetry: true,
      fix: null,
    });
  });

  it('gives no general reason when the server could not find what the list already says is gone', () => {
    expect(describeUnsaved(recordBalance(GONE), lookups).reasonKey).toBeNull();
    const notLatest = { ...recordBalance(GONE), status: 409, code: 'entry_not_latest' };
    expect(describeUnsaved(notLatest, lookups).reasonKey).toBe('errors.entryNotLatest');
  });

  it('says that the currency has left the list, and offers the form to choose another', () => {
    const write = unsaved(['inflows', 'create'], {
      ownerId: OWNER,
      input: inflowInput,
      idempotencyKey: KEY,
    });
    const refused = { ...write, status: 400, code: 'CURRENCY_NOT_CONNECTED' };
    expect(describeUnsaved(refused, lookups)).toMatchObject({
      reasonKey: 'errors.currencyNotConnected',
      canRetry: true,
      fix: { form: 'inflow' },
    });
  });

  it.each(['network', 'owner_changed'])(
    'offers no form for a write that may have been saved (%s): sending it again under its own key cannot make two',
    (code) => {
      const lost = { ...recordBalance(ALFA), status: null, code };
      expect(describeUnsaved(lost, lookups)).toMatchObject({ canRetry: true, fix: null });
    },
  );

  it('says why a write waits for the person after someone else had the device', () => {
    const write = { ...recordBalance(ALFA), status: null, code: 'owner_changed' };
    expect(describeUnsaved(write, lookups).reasonKey).toBe('unsaved.reason.ownerChanged');
  });

  it('offers both sending again and the form for a write that waited too long: the person checks the journal first', () => {
    // The server has forgotten its key, so neither way is protected from a
    // second row; the copy says so, and the person decides.
    const stale = { ...recordBalance(ALFA), status: null, code: 'expired' };
    expect(describeUnsaved(stale, lookups)).toMatchObject({
      canRetry: true,
      fix: { form: 'balance', accountId: ALFA },
    });
  });

  it('opens the form only with what the form takes, and not with what fails its contract', () => {
    const extra = unsaved(['accounts', 'record-balance'], {
      ownerId: OWNER,
      id: ALFA,
      input: { ...balanceInput, ownerId: OWNER, idempotencyKey: KEY },
      idempotencyKey: KEY,
    });
    const broken = unsaved(['transfers', 'create'], {
      ownerId: OWNER,
      input: { ...transferInput(WISE), amountSent: 'двести' },
      idempotencyKey: KEY,
    });

    expect(describeUnsaved(extra, lookups).fix).toEqual({
      form: 'balance',
      accountId: ALFA,
      draft: balanceInput,
      key: KEY,
    });
    expect(describeUnsaved(broken, lookups).fix).toBeNull();
  });

  it('does not call an account gone before the accounts have arrived', () => {
    const none = { list: [], gone: () => false };
    expect(describeUnsaved(recordBalance(ALFA), { accounts: none, sources: none })).toMatchObject({
      subject: null,
      subjectGone: false,
      amount: null,
      fix: null,
    });
  });

  it('does not call gone what an old list lacks, and still names what it has', () => {
    expect(describeUnsaved(recordBalance(GONE), old)).toMatchObject({
      subject: null,
      subjectGone: false,
    });
    expect(describeUnsaved(recordBalance(ALFA), old).subject).toBe('Альфа');
  });

  it('offers no form for a correction or a deletion: only sending it again', () => {
    const edit = unsaved(['accounts', 'edit-balance'], {
      ownerId: OWNER,
      accountId: ALFA,
      entryId: ENTRY,
      input: { amount: '1500', note: null },
    });
    const removal = unsaved(['accounts', 'delete-balance'], {
      ownerId: OWNER,
      accountId: ALFA,
      entryId: ENTRY,
    });

    expect(describeUnsaved(edit, lookups)).toMatchObject({
      kind: 'balance-edit',
      subject: 'Альфа',
      amount: { value: '1500', currency: 'RUB' },
      canRetry: true,
      fix: null,
    });
    expect(describeUnsaved(removal, lookups)).toMatchObject({
      kind: 'balance-delete',
      subject: 'Альфа',
      amount: null,
      fix: null,
    });
  });

  it('names a deletion by the record that was changed since, and asks about it', () => {
    const refused = (key: string, now: object) => ({
      ...unsaved(
        [key, 'delete'],
        { ownerId: OWNER, id: TRANSFER },
        {
          status: 409,
          code: 'record_changed',
        },
      ),
      changed: { now, mine: { amount: '200' }, rest: {}, fields: ['amount'], again: [] },
    });
    const transfer = refused('transfers', { fromAccountId: ALFA, toAccountId: WISE });
    const inflow = refused('inflows', { incomeSourceId: SALARY, amount: '777' });
    expect(describeUnsaved(transfer, lookups)).toMatchObject({
      kind: 'transfer-delete',
      subject: 'Альфа → Wise',
      reasonKey: 'errors.deleteChanged',
      changed: { deletion: true, rest: false },
      canRetry: true,
      fix: null,
    });
    expect(describeUnsaved(inflow, lookups)).toMatchObject({
      kind: 'inflow-delete',
      subject: 'Зарплата',
      changed: { deletion: true },
      fix: null,
    });
  });

  it('names a transfer by both accounts, in what was sent', () => {
    const write = unsaved(['transfers', 'create'], {
      ownerId: OWNER,
      input: transferInput(WISE),
      idempotencyKey: KEY,
    });
    expect(describeUnsaved(write, lookups)).toMatchObject({
      kind: 'transfer-create',
      subject: 'Альфа → Wise',
      subjectGone: false,
      amount: { value: '250', currency: 'RUB' },
      fix: { form: 'transfer', draft: transferInput(WISE), key: KEY },
    });
  });

  it('still offers a transfer’s form when one of its accounts is gone: another can be picked there', () => {
    const write = unsaved(['transfers', 'create'], {
      ownerId: OWNER,
      input: transferInput(GONE),
      idempotencyKey: KEY,
    });
    expect(describeUnsaved(write, lookups)).toMatchObject({
      subject: null,
      subjectGone: true,
      amount: { value: '250', currency: 'RUB' },
      fix: { form: 'transfer', draft: transferInput(GONE) },
    });
  });

  it('names an inflow by its source, in the source’s currency', () => {
    const write = unsaved(['inflows', 'create'], {
      ownerId: OWNER,
      input: inflowInput,
      idempotencyKey: KEY,
    });
    expect(describeUnsaved(write, lookups)).toMatchObject({
      kind: 'inflow-create',
      subject: 'Зарплата',
      amount: { value: '3000', currency: 'USD' },
      fix: { form: 'inflow', draft: inflowInput, key: KEY },
    });
  });

  it('shows an inflow in the currency it was typed in when it names one', () => {
    const write = unsaved(['inflows', 'create'], {
      ownerId: OWNER,
      input: { ...inflowInput, currency: 'EUR' },
      idempotencyKey: KEY,
    });
    expect(describeUnsaved(write, lookups).amount).toEqual({ value: '3000', currency: 'EUR' });
  });

  it.each([
    [
      ['transfers', 'update'],
      { ownerId: OWNER, id: TRANSFER, input: { amountSent: '260' } },
      'transfer-update',
    ],
    [['transfers', 'delete'], { ownerId: OWNER, id: TRANSFER }, 'transfer-delete'],
    [
      ['inflows', 'update'],
      { ownerId: OWNER, id: ENTRY, input: { amount: '3100' }, accountIds: [] },
      'inflow-update',
    ],
    [['inflows', 'delete'], { ownerId: OWNER, id: ENTRY, accountIds: [] }, 'inflow-delete'],
    [
      ['accounts', 'update'],
      { ownerId: OWNER, id: ALFA, input: { isPinned: true } },
      'account-update',
    ],
    [['me', 'update'], { ownerId: OWNER, input: { locale: 'en' } }, 'profile-update'],
  ])('tells %j by its kind, with no amount it cannot put a currency to', (key, variables, kind) => {
    expect(describeUnsaved(unsaved(key, variables), lookups)).toMatchObject({
      kind,
      amount: null,
      canRetry: true,
      fix: null,
    });
  });

  it('puts an edit made in an account’s form right there, and only such an edit', () => {
    const edit = (input: object, over = { status: 400 as number | null, code: 'VALIDATION' }) =>
      describeUnsaved(
        unsaved(['accounts', 'update'], { ownerId: OWNER, id: ALFA, input }, over),
        lookups,
      );
    const renamed = { name: 'Альфа 2', cardNetwork: 'Visa 4111 1111 1111 1234' };
    const row = edit(renamed, { status: 400, code: 'full_card_number' });
    expect(row.fix).toEqual({ form: 'account', accountId: ALFA });
    expect(row.reasonKey).toBe('errors.fullCardNumber');
    expect(JSON.stringify(row)).not.toContain('4111 1111');
    expect(edit(renamed, { status: null, code: 'network' }).fix).toBeNull();
  });

  /* The form sends what was touched and no more, so any field of it may come alone. */
  it.each([
    { name: 'Альфа 2' },
    { bank: 'Другой' },
    { country: 'DE' },
    { currency: 'EUR' },
    { isSpending: true },
    { colorway: 'teal' },
    { note: null },
    { kind: 'card', cardType: 'debit', cardNetwork: 'Visa', cardLast4: '1234' },
    /* An earlier release sent the whole form. */
    { name: 'Альфа', bank: 'A', country: 'RU', currency: 'RUB', kind: 'cash', isSpending: false },
  ])('knows an edit made in the form by any field of it: %j', (input) => {
    const write = unsaved(['accounts', 'update'], { ownerId: OWNER, id: ALFA, input });
    expect(describeUnsaved(write, lookups).fix).toEqual({ form: 'account', accountId: ALFA });
  });

  /* The star, a goal's link, the order, nothing, and what this release has no field for. */
  it.each([{ isPinned: true }, { goalId: null }, { sortOrder: 2 }, {}, { retired: 1 }, null])(
    'does not take a write made elsewhere for one: %j',
    (input) => {
      const write = unsaved(['accounts', 'update'], { ownerId: OWNER, id: ALFA, input });
      expect(describeUnsaved(write, lookups)).toMatchObject({ kind: 'account-update', fix: null });
    },
  );

  it('names an account change by the account', () => {
    const write = unsaved(['accounts', 'update'], {
      ownerId: OWNER,
      id: ALFA,
      input: { colorway: 'teal' },
    });
    expect(describeUnsaved(write, lookups)).toMatchObject({ subject: 'Альфа' });
  });

  it('can only let go of a write this release cannot send', () => {
    const write = unsaved(
      ['accounts', 'retired-write'],
      { ownerId: OWNER, input: { amount: '777' } },
      { status: null, code: 'unreplayable' },
    );
    expect(describeUnsaved(write, lookups)).toEqual({
      id: 'w1',
      kind: 'unknown',
      subject: null,
      subjectGone: false,
      amount: null,
      madeAt: 1_796_318_153_339,
      reasonKey: 'unsaved.reason.unreplayable',
      canRetry: false,
      fix: null,
    });
  });

  it.each([
    ['entry_not_latest', 409, 'errors.entryNotLatest'],
    ['INSUFFICIENT_FUNDS', 409, 'errors.insufficientFunds'],
    ['NOT_FOUND', 404, 'unsaved.reason.notFound'],
    ['record_gone', 404, 'unsaved.reason.notFound'],
    ['unsent_row', null, 'unsaved.reason.unsentRow'],
    ['network', null, 'unsaved.reason.network'],
    ['expired', null, 'unsaved.reason.expired'],
    ['VALIDATION', 400, 'unsaved.reason.refused'],
    ['unknown', null, 'unsaved.reason.refused'],
  ])('words the reason %s in the screen’s own words', (code, status, reasonKey) => {
    expect(describeUnsaved({ ...recordBalance(ALFA), code, status }, lookups).reasonKey).toBe(
      reasonKey,
    );
  });

  it('does not trust what an earlier release stored: a write missing its fields is told by its kind alone', () => {
    const write = unsaved(['accounts', 'record-balance'], { ownerId: OWNER });
    expect(describeUnsaved(write, lookups)).toMatchObject({
      kind: 'balance-record',
      subject: null,
      subjectGone: false,
      amount: null,
      canRetry: true,
      fix: null,
    });
  });
});

describe('a write that came late over a balance', () => {
  const E1 = '44444444-4444-4444-8444-444444444441';
  const E2 = '44444444-4444-4444-8444-444444444442';
  type Moved = NonNullable<UnsavedWrite['moved']>[number];
  const asked = (write: UnsavedWrite, moved: UnsavedWrite['moved']): UnsavedWrite => ({
    ...write,
    status: 409,
    code: 'balance_moved',
    moved,
  });
  const noon = '2026-12-10T12:00:00.000Z';
  const by = (more: Partial<Moved['since'][number]> = {}): Moved['since'][number] => ({
    kind: 'transfer',
    edited: false,
    amount: '50',
    name: 'Wise',
    cameAt: noon,
    recordedAt: noon,
    receivedOn: null,
    ...more,
  });
  const anew = (amount: string) => by({ kind: 'balance', amount, name: null });
  const onAlfa: Moved = {
    accountId: ALFA,
    balance: '950',
    together: '350',
    entryId: E1,
    since: [by()],
    more: 0,
  };
  const onWise: Moved = {
    ...onAlfa,
    accountId: WISE,
    balance: '80',
    together: '82.5',
    entryId: E2,
  };
  const transfer = unsaved(['transfers', 'create'], {
    ownerId: OWNER,
    input: transferInput(WISE),
    idempotencyKey: KEY,
  });
  const rub = (value: string) => ({ value, currency: 'RUB' });
  const question = (moved: Partial<Moved>) =>
    describeUnsaved(asked(recordBalance(ALFA), [{ ...onAlfa, ...moved }]), lookups);

  it('names what has come since, and each answer has the number it records', () => {
    const row = question({ more: 2 });
    expect(row).toMatchObject({ reasonKey: 'unsaved.moved.balance', canRetry: false, fix: null });
    expect(row.moved).toMatchObject({
      lead: 'unsaved.moved.typedBalance',
      typed: rub('1520.40'),
      operations: [
        { key: 'unsaved.moved.op.from', name: 'Wise', cameAt: noon, day: null, amount: rub('50') },
      ],
      more: 2,
      now: null,
      choices: [
        { answer: 'typed', key: 'unsaved.moved.yesTyped', amount: rub('1520.40') },
        { answer: 'together', key: 'unsaved.moved.noTogether', amount: rub('350') },
      ],
      enter: null,
      drop: 'unsaved.moved.drop',
    });
  });

  it.each([
    [by({ amount: '-50' }), 'op.to'],
    [by({ name: null }), 'op.transfer'],
    [by({ edited: true }), 'edited.from'],
    [by({ kind: 'inflow', name: 'Wages', receivedOn: '2026-12-10' }), 'op.inflow'],
    [
      by({ kind: 'inflow', name: 'Wages', receivedOn: '2026-12-10', edited: true }),
      'edited.inflow',
    ],
    [anew('700'), 'op.balance'],
  ])('knows each operation by its own words: %#', (since, key) => {
    expect(question({ since: [since] }).moved?.operations[0]?.key).toBe(`unsaved.moved.${key}`);
  });

  it('says the day of an operation that was put down on another one', () => {
    const dayOf = (more: Partial<Moved['since'][number]>) =>
      question({ since: [by(more)] }).moved?.operations[0]?.day;
    expect(dayOf({ kind: 'inflow', receivedOn: '2026-12-09' })).toBe('2026-12-09');
    expect(dayOf({ recordedAt: '2026-12-07T12:00:00.000Z' })).toBe('2026-12-07');
    /* The end of the day it is kept by is another day in half of the world. */
    const late = { recordedAt: '2026-12-10T23:59:59.999Z', receivedOn: '2026-12-10' };
    expect(dayOf({ kind: 'inflow', ...late })).toBeNull();
  });

  it('offers no number where none can be worked out: what is there now, and to enter it', () => {
    const typed = '2026-12-01T10:00:00.000Z';
    const write = recordBalance(ALFA);
    const vars = write.variables as { input: object };
    const dated = { ...write, variables: { ...vars, input: { ...vars.input, recordedAt: typed } } };
    const moved = { ...onAlfa, together: null, since: [by({ edited: true })] };
    const row = describeUnsaved(asked(dated, [moved]), lookups);
    expect(row.reasonKey).toBe('unsaved.moved.balanceAnew');
    expect(row.moved).toMatchObject({
      lead: 'unsaved.moved.typedBalanceChanged',
      now: rub('950'),
      ask: 'unsaved.moved.askStill',
      choices: [{ answer: 'typed', amount: rub('1520.40') }],
      enter: { form: 'balance', accountId: ALFA, key: KEY, draft: { amount: '1520.40' } },
    });
    expect(row.moved?.enter).not.toHaveProperty('draft.recordedAt');
    expect(question({ together: null, since: [anew('950')] }).moved?.lead).toBe(
      'unsaved.moved.typedBalance',
    );
    expect(question({ together: null, since: [], entryId: null }).moved).toMatchObject({
      lead: 'unsaved.moved.typedBalanceOnly',
      operations: [],
      now: rub('950'),
    });
  });

  it('names each account of a transfer, or the one that was not entered again', () => {
    const both = describeUnsaved(
      asked(transfer, [
        { ...onAlfa, balance: '970', together: '920', since: [anew('950')] },
        { ...onWise, since: [] },
      ]),
      lookups,
    );
    expect(both.moved).toMatchObject({
      lead: 'unsaved.moved.typedTransfer',
      operations: [
        /* What was typed there, and what is there now is in the sum. */
        { name: 'Альфа', cameAt: noon, amount: rub('950'), with: rub('920') },
        { name: 'Wise', cameAt: null, amount: { value: '80' }, with: { value: '82.5' } },
      ],
      other: null,
    });
    const one = describeUnsaved(asked(transfer, [onWise]), lookups);
    expect(one.moved?.other).toBe('Альфа');
    expect(one.moved?.choices).toEqual([
      { answer: 'dismiss', key: 'unsaved.moved.yesTransfer', amount: null },
      { answer: 'typed', key: 'unsaved.moved.noTransfer', amount: null },
    ]);
    expect(one.moved?.drop).toBeNull();
  });

  it('lets an inflow be recorded without the account that counts it', () => {
    const inflow = unsaved(['inflows', 'create'], {
      ownerId: OWNER,
      input: { ...inflowInput, accountId: ALFA, creditedAmount: '270000' },
      idempotencyKey: KEY,
    });
    const row = describeUnsaved(asked(inflow, [onAlfa]), lookups);
    expect(row.reasonKey).toBe('unsaved.moved.inflow');
    expect(row.moved?.choices.map((c) => c.answer)).toEqual(['apart', 'typed']);
    expect(namedBy([asked(inflow, [onAlfa])]).accounts).toEqual([ALFA]);
  });

  it('asks nothing it cannot put a number to: the account is not known here', () => {
    const row = describeUnsaved(asked(recordBalance(GONE), [{ ...onAlfa, accountId: GONE }]), old);
    expect(row.moved).toBeUndefined();
    expect(row.canRetry).toBe(false);
  });
});

it('names shared goals on both sides of an offline conflict', () => {
  const input = { goalIds: [ENTRY, KEY] };
  const now = { goalIds: [ENTRY] };
  const write = {
    ...unsaved(
      ['accounts', 'update'],
      { ownerId: OWNER, id: ALFA, input },
      { status: 409, code: 'record_changed' },
    ),
    changed: { now, mine: input, rest: {}, fields: ['goalIds'], again: [] },
  };
  const names = {
    ...lookups,
    goals: [
      { id: ENTRY, name: 'Резерв' },
      { id: KEY, name: 'Поездка' },
    ],
  };
  const row = describeUnsaved(write, names);
  expect(row.changed?.say('goalIds', input)).toBe('Резерв, Поездка');
  expect(row.changed?.say('goalIds', now)).toBe('Резерв');
  expect(row.changed?.say('goalIds', { goalIds: [GONE] })).toBeUndefined();
  expect(row.fix).toBeNull();
});

it('a parked purchase with a different statement asks again, retaining its original intent', () => {
  const pending = { id: 'pending-' + KEY, version: '' };
  const input = {
    amount: '7',
    currency: 'EUR',
    accountId: ALFA,
    way: 'debit',
    spentOn: '2026-01-03',
    budgetId: WISE,
    note: 'tea',
    queued: true,
    seen: { current: pending, stated: pending },
  };
  const write = unsaved(
    ['spends', 'create'],
    { input, idempotencyKey: KEY, ownerId: OWNER },
    { status: 409, code: 'spend_balance_changed' },
  );
  expect(namedBy([write]).accounts).toEqual([ALFA]);
  expect(describeUnsaved(write, lookups)).toMatchObject({
    kind: 'spend-create',
    subject: 'Альфа',
    amount: { value: '7', currency: 'EUR' },
    canRetry: false,
    fix: {
      form: 'spend',
      key: KEY,
      draft: { amount: '7', accountId: ALFA, spentOn: '2026-01-03', note: 'tea', budgetId: WISE },
    },
  });
  expect(describeUnsaved({ ...write, code: 'network' }, lookups)).toMatchObject({
    canRetry: true,
    fix: null,
  });
  expect(
    describeUnsaved({ ...write, status: 503, code: 'spends_read_only' }, lookups),
  ).toMatchObject({
    reasonKey: 'errors.spendsReadOnly',
    canRetry: true,
  });
  expect(describeUnsaved({ ...write, code: 'unsent_row' }, lookups)).toMatchObject({
    reasonKey: 'unsaved.reason.waitBalance',
    canRetry: true,
  });
});
