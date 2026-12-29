import { afterEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises, type VueWrapper } from '@vue/test-utils';
import { QueryClient } from '@tanstack/vue-query';
import type { Component } from 'vue';
import { AMOUNT_MASK } from '@magermoney/ui';
import { leaks } from '@magermoney/ui/test/leaks';
import ru from '../src/locales/ru.json';
import en from '../src/locales/en.json';
import RecordBalanceSheet from '../src/modules/accounts/ui/RecordBalanceSheet.vue';
import InflowSheet from '../src/modules/income/ui/InflowSheet.vue';
import ManualRateSheet from '../src/modules/rates/ui/ManualRateSheet.vue';
import TransferSheet from '../src/modules/transfers/ui/TransferSheet.vue';
import countryEn from '../src/locales/country.en.json';
import countryRu from '../src/locales/country.ru.json';
import { changedRows, recordRows, type Changed } from '../src/shared/forms/changed-fields.js';
import './fixtures/change-question.js';
import { amountsSwitch, stillClock, wholePage } from './fixtures/hidden-amounts.js';
import { inflowDto, sourceDto } from './fixtures/income.js';
import { acc, apiOf, json, mountAt } from './fixtures/income-mount.js';
import { versionedServer } from './fixtures/versioned-server.js';

/**
 * A sheet standing open over a record that somebody else changes: what the server
 * says to its save, and what the person is asked (ADR 0031). The forms are asked
 * the same in `entity-forms-follow.test.ts`.
 */

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast }) };
});

const A = '33333333-3333-4333-8333-333333333333';
const B = '66666666-6666-4666-8666-666666666666';
const entry = {
  id: '22222222-2222-4222-8222-222222222222',
  accountId: A,
  amount: '100',
  recordedAt: '2026-09-11T00:00:00.000Z',
  origin: 'manual' as const,
  transferId: null,
  inflowId: null,
  note: null,
};
const transfer = {
  id: '55555555-5555-4555-8555-555555555555',
  fromAccountId: A,
  toAccountId: B,
  amountSent: '100',
  amountReceived: '100',
  occurredAt: '2026-09-11T00:00:00.000Z',
  note: null,
  realisedRate: null,
  fee: '0',
};
const inflow = { ...inflowDto, amount: '100', accountId: A, creditedAmount: '100' };

const page = () => new DOMWrapper(document.body);
const at = (id: string) => page().get(`[data-testid="${id}"]`);
const has = (id: string) => page().find(`[data-testid="${id}"]`).exists();
const amount = () => page().get<HTMLInputElement>('[data-slot="quick-action-amount"] input');
const settle = async () => {
  for (let i = 0; i < 6; i++) await flushPromises();
  await new Promise((r) => setTimeout(r));
  await flushPromises();
};
const save = async () => {
  await page().get('[data-slot="quick-action-confirm"]').trigger('click');
  await settle();
};
const answer = async (which: 'save-mine' | 'keep-theirs' | 'back') => {
  await at(`changed-${which}`).trigger('click');
  await settle();
};
const said = (side: 'now' | 'mine') =>
  page()
    .findAll(`[data-testid="changed-${side}"]`)
    .map((d) => d.text().replace(/\s/g, ' '));

let mounted: VueWrapper | undefined;
const NOTE = { 'the balance': 'balance-note' };
interface Sheet {
  name: string;
  component: Component;
  path: string;
  row: Record<string, unknown>;
  props: (seen: object) => object;
  field: string;
}
const SHEETS: readonly Sheet[] = [
  {
    name: 'the balance',
    component: RecordBalanceSheet,
    path: `/balances/${entry.id}`,
    row: entry,
    props: (seen: object) => ({ accountId: A, entry: seen }),
    field: 'amount',
  },
  {
    name: 'the transfer',
    component: TransferSheet,
    path: `/transfers/${transfer.id}`,
    row: transfer,
    props: (seen: object) => ({ transfer: seen }),
    field: 'amountSent',
  },
  {
    name: 'the inflow',
    component: InflowSheet,
    path: `/inflows/${inflow.id}`,
    row: inflow,
    props: (seen: object) => ({ inflow: seen }),
    field: 'amount',
  },
];

async function open(sheet: Sheet, list = [acc(A, 'USD'), acc(B, 'USD')]) {
  const server = versionedServer({ [sheet.path]: sheet.row });
  const reads = apiOf((path) => {
    if (path === '/accounts') return json(list);
    if (path === '/income-sources') return json([sourceDto]);
    return undefined;
  });
  const { wrapper } = await mountAt(
    sheet.component as Component,
    '/',
    (path, init) =>
      init?.method && init.method !== 'GET' ? server.edit(path, init) : reads(path, init),
    { props: { open: true, ...sheet.props(server.row(sheet.path)!) } as never },
  );
  mounted = wrapper as unknown as VueWrapper;
  await settle();
  return server;
}
const closed = () => mounted?.emitted('update:open')?.at(-1)?.[0] === false;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  toast.mockClear();
  amountsSwitch();
  document.body.innerHTML = '';
});

describe.each(SHEETS)('$name changed elsewhere while its sheet is open', (sheet) => {
  /** 200 here, and 300 on another device before it. */
  const conflict = async (over: object = { [sheet.field]: '300' }, mine = '200') => {
    const server = await open(sheet);
    server.elsewhere(sheet.path, over as Record<string, unknown>);
    await amount().setValue(mine);
    await save();
    return server;
  };

  it('is not written over: the sheet stays and shows both amounts', async () => {
    const server = await conflict();
    expect(server.row(sheet.path)).toMatchObject({ [sheet.field]: '300' });
    expect(closed()).toBe(false);
    expect(at('changed-elsewhere').text()).toContain(ru.form.changed.title);
    expect(said('now')[0]).toContain('300');
    expect(said('mine')[0]).toContain('200');
    /* Said once: a toast would lie over the question. */
    expect(toast).not.toHaveBeenCalled();
    /* As in its row: what came is green with a plus, what lies or was moved is ink. */
    const came = sheet.name === 'the inflow';
    for (const side of ['now', 'mine']) {
      expect(at(`changed-${side}`).text().includes('+')).toBe(came);
      expect(at(`changed-${side}`).find('.text-inflow').exists()).toBe(came);
    }
  });

  it('is written once they have seen the other amount and keep theirs', async () => {
    const server = await conflict();
    await answer('save-mine');
    expect(server.landed.map((l) => l.status)).toEqual([409, 200]);
    expect(server.row(sheet.path)).toMatchObject({ [sheet.field]: '200' });
    expect(closed()).toBe(true);
  });

  it('keeps the other amount when they take it, and nothing more is written', async () => {
    const server = await conflict();
    await answer('keep-theirs');
    expect(server.landed).toHaveLength(1);
    expect(server.row(sheet.path)).toMatchObject({ [sheet.field]: '300' });
    expect(closed()).toBe(true);
  });

  it('keeps what was typed when they go back', async () => {
    const server = await conflict();
    await answer('back');
    expect(has('changed-elsewhere')).toBe(false);
    expect(amount().element.value).toBe('200');
    await save();
    expect(has('changed-elsewhere')).toBe(true);
    expect(server.row(sheet.path)).toMatchObject({ [sheet.field]: '300' });
  });

  it('is saved without a question when only its note was changed elsewhere', async () => {
    const server = await conflict({ note: 'из другого места' });
    expect(has('changed-elsewhere')).toBe(false);
    expect(server.row(sheet.path)).toMatchObject({
      [sheet.field]: '200',
      note: 'из другого места',
    });
    expect(closed()).toBe(true);
  });

  it('says that it is gone when it was deleted there, and not to try again', async () => {
    const server = await open(sheet);
    await amount().setValue('300');
    server.removed(sheet.path);
    await save();
    expect(server.landed.map((l) => l.status)).toEqual([404]);
    expect(has('changed-elsewhere')).toBe(false);
    expect(toast.mock.calls.map(([words]) => (words as () => string)())).toEqual([ru.form.gone]);
  });

  it('says nothing of either amount while amounts are hidden', async () => {
    stillClock();
    const hidden = amountsSwitch();
    await conflict({ [sheet.field]: '7654321' }, '200000');
    hidden.value = true;
    await settle();
    const before = wholePage();
    expect(leaks(document, ['7654321', '200000'])).toEqual([]);
    expect(said('now')).toHaveLength(1);
    mounted!.unmount();
    document.body.innerHTML = '';
    hidden.value = false;
    await conflict({ [sheet.field]: '12' }, '200000');
    hidden.value = true;
    await settle();
    expect(wholePage()).toBe(before);
  });
});

it('saves the note the person wrote when they take the other amount of a balance', async () => {
  const balance = SHEETS[0]!;
  const server = await open(balance);
  server.elsewhere(balance.path, { amount: '300' });
  await amount().setValue('200');
  await at(NOTE['the balance']).get('input, textarea').setValue('по выписке');
  await save();
  expect(at('changed-elsewhere').text()).toContain(ru.form.changed.rest);
  await answer('keep-theirs');
  expect(server.landed.at(-1)).toMatchObject({ body: { note: 'по выписке' }, status: 200 });
  expect(server.row(balance.path)).toMatchObject({ amount: '300', note: 'по выписке' });
});

/** Found by the review of TASK-172: the window said less than it sent. */
describe('a transfer between two currencies', () => {
  const across: Sheet = {
    ...SHEETS[1]!,
    row: { ...transfer, amountReceived: '110', realisedRate: '1.1', fee: null },
  };
  const open2 = () => open(across, [acc(A, 'EUR'), acc(B, 'USD')]);
  const arrivedField = () =>
    page().get<HTMLInputElement>('[data-testid="transfer-received"] input');

  it('shows both sides, and leaves the one they did not touch as it is now', async () => {
    const server = await open2();
    server.elsewhere(across.path, { amountReceived: '118.5' });
    await amount().setValue('101');
    await save();
    expect(said('now')).toEqual([expect.stringContaining('100'), expect.stringContaining('118,5')]);
    expect(said('mine')).toEqual([expect.stringContaining('101'), ru.form.changed.stays]);
    await answer('save-mine');
    expect(server.landed.at(-1)).toMatchObject({ body: { amountSent: '101' }, status: 200 });
    expect(server.landed.at(-1)!.body).not.toHaveProperty('amountReceived');
    expect(server.row(across.path)).toMatchObject({ amountSent: '101', amountReceived: '118.5' });
    expect(closed()).toBe(true);
  });

  it('takes both sides as they are now when they keep the present ones', async () => {
    const server = await open2();
    server.elsewhere(across.path, { amountReceived: '118.5' });
    await amount().setValue('101');
    await save();
    await answer('keep-theirs');
    expect(server.landed).toHaveLength(1);
    expect(server.row(across.path)).toMatchObject({ amountSent: '100', amountReceived: '118.5' });
  });

  it('sends what is typed after going back, both sides if both were', async () => {
    const server = await open2();
    server.elsewhere(across.path, { amountReceived: '118.5' });
    await amount().setValue('101');
    await arrivedField().setValue('112');
    await save();
    expect(said('mine')).toEqual([expect.stringContaining('101'), expect.stringContaining('112')]);
    await answer('back');
    await save();
    await answer('save-mine');
    expect(server.row(across.path)).toMatchObject({ amountSent: '101', amountReceived: '112' });
  });
});

it('a transfer in one currency is asked about by its fee, and keeps the present one', async () => {
  const sheet: Sheet = { ...SHEETS[1]!, row: { ...transfer, amountReceived: '98', fee: '2' } };
  const server = await open(sheet);
  server.elsewhere(sheet.path, { amountReceived: '95', fee: '5' });
  await amount().setValue('200');
  await save();
  expect(said('now')).toEqual([expect.stringContaining('100'), expect.stringContaining('5')]);
  expect(said('mine')).toEqual([expect.stringContaining('200'), ru.form.changed.stays]);
  await answer('save-mine');
  /* The server keeps the fee of a transfer whose sent amount alone is changed. */
  expect(server.landed.at(-1)).toMatchObject({ body: { amountSent: '200' }, status: 200 });
});

describe('an inflow moved to another account elsewhere', () => {
  const crossed: Sheet = {
    ...SHEETS[2]!,
    row: { ...inflow, currency: 'GBP', creditedAmount: '90', realisedRate: '0.9' },
  };
  const move = async (typed: () => Promise<void>, there: object = {}) => {
    const server = await open(crossed, [acc(A, 'EUR'), acc(B, 'RUB')]);
    server.elsewhere(crossed.path, {
      accountId: B,
      creditedAmount: '9000',
      realisedRate: '90',
      ...there,
    });
    await typed();
    await save();
    return server;
  };
  const credited = () => page().get<HTMLInputElement>('[data-testid="inflow-credited"] input');

  it('says so, and does not carry the credited amount into another currency', async () => {
    const server = await move(async () => {
      await amount().setValue('110');
    });
    expect(said('now')[1]).toContain('RUB');
    expect(said('now')[2]).toContain('9 000');
    expect(said('mine')).toEqual([
      expect.stringContaining('110'),
      ru.form.changed.stays,
      ru.form.changed.again,
    ]);
    await answer('save-mine');
    /* Nothing is sent before it is entered, and the field says what is wanted. */
    expect(server.landed).toHaveLength(1);
    expect(closed()).toBe(false);
    expect(credited().element.value).toBe('');
    expect(amount().element.value).toBe('110');
    expect(credited().attributes('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(credited().element);
    await credited().setValue('9900');
    await save();
    expect(server.landed.at(-1)!.body).toEqual({ amount: '110', creditedAmount: '9900' });
    expect(server.row(crossed.path)).toMatchObject({ accountId: B, creditedAmount: '9900' });
    expect(closed()).toBe(true);
  });

  it('a corrected credited amount is not lost in silence where there is no place for it', async () => {
    const server = await move(
      async () => {
        await credited().setValue('91');
      },
      { accountId: null, creditedAmount: null, realisedRate: null },
    );
    expect(said('now')[0]).toBe(ru.inflows.noAccount);
    expect(said('mine')).toEqual([ru.form.changed.stays, ru.form.changed.again]);
    await answer('save-mine');
    expect(server.landed).toHaveLength(1);
    expect(closed()).toBe(false);
  });

  it('stays there with what has reached it when they keep the present one', async () => {
    const server = await move(async () => {
      await amount().setValue('110');
    });
    await answer('keep-theirs');
    expect(server.landed).toHaveLength(1);
    expect(server.row(crossed.path)).toMatchObject({ amount: '100', creditedAmount: '9000' });
    expect(closed()).toBe(true);
  });
});

describe('a manual rate', () => {
  const PATH = '/rates/manual';
  const openRate = async (there: string | null) => {
    const row = there && { base: 'EUR', quote: 'USD', value: there, source: 'manual' };
    const server = versionedServer({ [PATH]: row || null });
    const reads = apiOf(() => undefined);
    const { wrapper } = await mountAt(
      ManualRateSheet as Component,
      '/',
      async (path, init) => {
        if (init?.method !== 'PUT') return reads(path, init);
        const { value, ...address } = JSON.parse(String(init.body)) as Record<string, string>;
        const answered = await server.edit(path, { ...init, body: JSON.stringify({ value }) });
        /* The day and the currency are its address. */
        const body = (await answered.json()) as { current?: object | null };
        const whole = { quote: 'USD', source: 'manual', ...address };
        return json(
          body.current === undefined
            ? { ...body, ...whole }
            : { ...body, current: body.current && { ...body.current, ...whole } },
          answered.status,
        );
      },
      { props: { open: true, base: 'EUR' } as never },
    );
    mounted = wrapper as unknown as VueWrapper;
    await settle();
    return server;
  };

  it('is written where there was none', async () => {
    const server = await openRate(null);
    await amount().setValue('1.2');
    await save();
    expect(server.landed).toMatchObject([{ version: 'none', status: 200 }]);
    expect(closed()).toBe(true);
  });

  it('set elsewhere for the same day is shown, and written over only when asked', async () => {
    const server = await openRate('1.3');
    await amount().setValue('1.2');
    await save();
    expect(server.row(PATH)).toMatchObject({ value: '1.3' });
    expect(said('now')).toEqual(['1,3']);
    expect(said('mine')).toEqual(['1,2']);
    await answer('save-mine');
    expect(server.row(PATH)).toMatchObject({ value: '1.2' });
    expect(closed()).toBe(true);
  });

  it('changed elsewhere while the sheet is open is asked about, though the list has it by now', async () => {
    /* 1.25 when the sheet opened, 1.4 by the press. */
    const today = new Date().toISOString().slice(0, 10);
    const server = versionedServer({ [PATH]: { value: '1.25' } });
    const whole = () => ({
      base: 'EUR',
      quote: 'USD',
      source: 'manual',
      date: today,
      ...server.row(PATH)!,
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const reads = apiOf((path) => (path.startsWith('/rates') ? json([whole()]) : undefined));
    const { wrapper } = await mountAt(
      ManualRateSheet as Component,
      '/',
      async (path, init) => {
        if (init?.method !== 'PUT') return reads(path, init);
        const { value } = JSON.parse(String(init.body)) as { value: string };
        const answered = await server.edit(PATH, { ...init, body: JSON.stringify({ value }) });
        const body = (await answered.json()) as { current?: object };
        return json(body.current ? { ...body, current: whole() } : whole(), answered.status);
      },
      { props: { open: true, base: 'EUR' } as never },
      false,
      client,
    );
    mounted = wrapper as unknown as VueWrapper;
    await settle();
    server.elsewhere(PATH, { value: '1.4' });
    await client.invalidateQueries();
    await settle();
    expect(page().text()).toContain('1,4');
    await amount().setValue('1.3');
    await save();
    expect(said('now')).toEqual(['1,4']);
    expect(server.row(PATH)).toMatchObject({ value: '1.4' });
    await answer('save-mine');
    expect(server.row(PATH)).toMatchObject({ value: '1.3' });
  });

  it('set elsewhere stays when they take it', async () => {
    const server = await openRate('1.3');
    await amount().setValue('1.2');
    await save();
    await answer('keep-theirs');
    expect(server.row(PATH)).toMatchObject({ value: '1.3' });
    expect(closed()).toBe(true);
  });
});

describe.each([
  ['ru', { ...ru, ...countryRu }],
  ['en', { ...en, ...countryEn }],
] as const)('what each field is called and says, in %s', (locale, messages) => {
  const t = (key: string) => {
    const found = key
      .split('.')
      .reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], messages);
    if (typeof found !== 'string') throw new Error(`No words: ${key}`);
    return found;
  };
  const rowsOf = (changed: Changed) => changedRows(changed, { t, locale });
  /** Every field an edit can change, by a value it may have and another one. */
  const VALUES: Record<string, [unknown, unknown]> = {
    name: ['A', 'B'],
    displayName: ['A', 'B'],
    bank: ['A', 'B'],
    country: ['RU', 'DE'],
    kind: ['cash', 'card'],
    isSpending: [true, false],
    isPinned: [true, false],
    cardType: ['debit', 'credit'],
    cardNetwork: ['A', 'B'],
    cardTier: ['A', null],
    cardLast4: ['1111', '2222'],
    cardExpires: ['2028-01-31', '2029-01-31'],
    colorway: ['red', 'blue'],
    note: ['A', null],
    goalId: [null, A],
    archivedAt: [null, 'now'],
    icon: ['🚗', null],
    color: ['red', 'blue'],
    countsInTotal: [true, false],
    acquiredOn: ['2026-01-01', null],
    purchasePrice: ['10', '20'],
    value: ['1.1', '1.2'],
    valuedOn: ['2026-01-01', '2026-01-02'],
    monthlyLimit: ['10', '20'],
    activeFrom: ['2026-01-01', '2026-01-02'],
    activeTo: [null, '2026-01-02'],
    categoryId: [A, B],
    amount: ['10', '20'],
    period: ['monthly', 'yearly'],
    billingDay: [1, null],
    billingMonth: [1, 12],
    targetAmount: ['10', '20'],
    targetDate: ['2026-01-01', null],
    achievedAt: [null, '2026-01-02T00:00:00.000Z'],
    grossAmount: ['10', '20'],
    taxRate: ['0.1', '0.255'],
    commissionRate: ['0', '0.01'],
    payDays: [[1, 15], []],
    isPrimary: [true, false],
    defaultAccountId: [null, A],
    accountId: [null, A],
    creditedAmount: ['10', '20'],
    receivedOn: ['2026-01-01', '2026-01-02'],
    realisedRateToUsd: ['1.1', null],
    amountSent: ['10', '20'],
    amountReceived: ['10', '20'],
    fee: ['1', '2'],
    occurredAt: ['2026-01-02T00:00:00.000Z', '2026-01-03T00:00:00.000Z'],
    recordedAt: ['2026-01-02T00:00:00.000Z', '2026-01-03T00:00:00.000Z'],
    comment: ['A', 'B'],
    locale: ['ru', 'en'],
    defaultCurrency: ['USD', 'EUR'],
    reportingCurrencies: [['USD'], ['EUR', 'USD']],
    avatarEmoji: ['🙂', null],
    avatarColor: ['red', null],
  };
  it('omits the old expense flag from a conflict', () => {
    expect(
      rowsOf({ now: { isEssential: true }, mine: { isEssential: false }, fields: ['isEssential'] }),
    ).toEqual([]);
  });
  /* A fee is what was sent less what arrived. */
  const FEE = { amountSent: '10', amountReceived: '9' };
  it.each(Object.entries(VALUES))('%s', (field, [now, mine]) => {
    const fee = field === 'fee';
    const [row] = rowsOf({
      now: { currency: 'USD', ...(fee && FEE), [field]: now },
      mine: fee ? { amountReceived: '8' } : { [field]: mine },
      fields: [field],
    });
    expect(row!.label).not.toBe('');
    expect(row!.now.text).not.toBe('');
    expect(row!.now.text).not.toBe(row!.mine.text);
    /* An id is never read out. */
    expect(row!.mine.text).not.toContain('3333');
  });

  it.each(['note', 'comment'])('says nothing of a %s while amounts are hidden', (field) => {
    const changed = { now: { [field]: '7654321 left' }, mine: { [field]: '12' }, fields: [field] };
    const shown = () => {
      const [asked] = rowsOf(changed);
      const [deleted] = recordRows(changed.now, [field], changed, { t, locale });
      return [asked!.now, asked!.mine, deleted!.now, deleted!.was].map((v) => v!.text);
    };
    expect(shown()).toEqual(['7654321 left', '12', '7654321 left', '12']);
    amountsSwitch(true);
    /* That there is one, and nothing more: not even whether the two are alike. */
    expect(shown()).toEqual(Array(4).fill(AMOUNT_MASK));
  });

  it('writes what comes and what goes with the sign it has in its row', () => {
    const record = { amount: '10', currency: 'USD' };
    const look = (over: object, field = 'amount') => {
      const [row] = rowsOf({
        now: { ...record, ...over },
        mine: { [field]: '0' },
        fields: [field],
      });
      return [row!.now, row!.mine].map(({ text, flow }) => [text.replace(/[^+−]/g, ''), flow]);
    };
    const NOTHING = ['', undefined];
    expect(look({ incomeSourceId: A })).toEqual([['+', 'in'], NOTHING]);
    expect(look({ period: 'monthly' })).toEqual([['−', 'out'], NOTHING]);
    expect(look({ grossAmount: '10' }, 'grossAmount')).toEqual([['+', 'in'], NOTHING]);
    expect(look({})).toEqual([NOTHING, NOTHING]);
    expect(look({ monthlyLimit: '10' }, 'monthlyLimit')).toEqual([NOTHING, NOTHING]);
    amountsSwitch(true);
    expect(look({ incomeSourceId: A })).toEqual([NOTHING, NOTHING]);
  });

  it('tells two amounts of one number apart by their currencies, on one line', () => {
    const rows = rowsOf({
      now: { amount: '10', currency: 'USD' },
      mine: { amount: '10', currency: 'EUR' },
      fields: ['amount', 'currency'],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.now.text).toContain('USD');
    expect(rows[0]!.mine.text).toContain('EUR');
  });

  it('writes a small amount in full, and not as the same rounded number', () => {
    const [row] = rowsOf({
      now: { amount: '0.00123456', currency: 'BTC' },
      mine: { amount: '0.00123457' },
      fields: ['amount'],
    });
    expect(row!.now.text).not.toBe(row!.mine.text);
  });
});
