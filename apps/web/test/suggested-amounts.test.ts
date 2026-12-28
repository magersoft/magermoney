import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, type VueWrapper } from '@vue/test-utils';
import { onlineManager, QueryClient } from '@tanstack/vue-query';
import type { Component } from 'vue';
import { defaultQueryOptions } from '../src/app/query.js';
import ru from '../src/locales/ru.json';
import InflowSheet from '../src/modules/income/ui/InflowSheet.vue';
import { payoutWindow } from '../src/modules/income/application/use-expected-payout.js';
import { INCOME_SOURCES_KEY } from '../src/modules/income/application/use-income-sources.js';
import { inflowsKey } from '../src/modules/income/application/use-inflows.js';
import TransferSheet from '../src/modules/transfers/ui/TransferSheet.vue';
import { amountsSwitch, stillClock, wholePage } from './fixtures/hidden-amounts.js';
import { inflowDto, sourceDto, SOURCE_ID } from './fixtures/income.js';
import { acc, apiOf, cur, json, mountAt } from './fixtures/income-mount.js';

/*
 * TASK-138, Q-4 and Q-5: the payout of the day and the amount by the rate are
 * offered, and get into a field only by a press.
 */
const { toast } = vi.hoisted(() => ({ toast: Object.assign(vi.fn(), { dismiss: vi.fn() }) }));
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast }) };
});

const TODAY = '2026-12-28';
const USD = '33333333-3333-4333-8333-333333333333';
const EUR = '44444444-4444-4444-8444-444444444444';
const GBP = '55555555-5555-4555-8555-555555555555';
const EUR2 = '66666666-6666-4666-8666-666666666666';
const OTHER = '77777777-7777-4777-8777-777777777777';
/** 765 a month in two parts, on the 10th and the 25th. */
const salary = sourceDto;
const rent = {
  ...sourceDto,
  id: OTHER,
  name: 'Rent',
  grossAmount: '900',
  taxRate: '0',
  commissionRate: '0',
  payDays: [28],
  isPrimary: false,
  netMonthly: '900',
};
const got = (receivedOn: string, amount = '382.50') => ({
  ...inflowDto,
  id: `22222222-2222-4222-8222-2222${receivedOn.replaceAll('-', '')}`,
  receivedOn,
  amount,
});
const rate = (base: string, value: string, date = TODAY) => ({
  base,
  quote: 'USD',
  value,
  date,
  source: 'api',
});

let server: {
  sources: object[];
  inflows: object[];
  accounts: object[];
  rates: object[];
  /** Holds an answer back until it is let go. */
  held: Record<string, Promise<void> | undefined>;
};
let calls: [string, RequestInit | undefined][];
let wrapper: VueWrapper | undefined;
let client: QueryClient;

const fetch = apiOf(async (path, init) => {
  calls.push([path, init]);
  if (init?.method === 'POST') {
    const sent = JSON.parse(init.body as string) as object;
    return path === '/transfers'
      ? json(
          {
            id: EUR,
            realisedRate: null,
            fee: null,
            note: null,
            occurredAt: `${TODAY}T10:00:00.000Z`,
            ...sent,
          },
          201,
        )
      : json({ ...inflowDto, ...sent }, 201);
  }
  const list = path.split('?')[0]!;
  await server.held[list];
  if (list === '/income-sources') return json(server.sources);
  if (list === '/inflows') return json(server.inflows);
  if (list === '/accounts') return json(server.accounts);
  if (list === '/rates') return json(server.rates);
  if (list === '/me/currencies') return json(['USD', 'EUR', 'GBP'].map(cur));
  return undefined as never;
});
const settle = async () => {
  for (let i = 0; i < 12; i++) await new Promise((done) => setTimeout(done));
};
async function open(sheet: Component, props: object = {}) {
  const mounted = await mountAt(
    sheet,
    '/',
    fetch as never,
    { props: { open: true, ...props } } as never,
    false,
    client,
  );
  wrapper = mounted.wrapper as unknown as VueWrapper;
  await settle();
}
beforeEach(() => {
  stillClock(new Date(`${TODAY}T12:00:00.000Z`));
  amountsSwitch(false);
  calls = [];
  server = {
    sources: [salary],
    inflows: [got('2026-12-10')],
    accounts: [acc(USD, 'USD'), acc(EUR, 'EUR'), acc(EUR2, 'EUR'), acc(GBP, 'GBP')],
    rates: [rate('EUR', '1.16'), rate('GBP', '1.25')],
    held: {},
  };
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  onlineManager.setOnline(true);
  document.body.innerHTML = '';
});

const body = () => new DOMWrapper(document.body);
const amount = () => body().get<HTMLInputElement>('[data-slot="quick-action-amount"] input');
const select = (id: string) => body().get<HTMLSelectElement>(`[data-testid="${id}"] select`);
const input = (id: string) => body().get<HTMLInputElement>(`[data-testid="${id}"] input`);
const offer = (id: string) => body().find(`[data-testid="${id}"]`);
const button = (id: string) => body().find<HTMLButtonElement>(`[data-testid="${id}"] button`);
/** What it says, with the spaces of the formatter as plain ones. */
const words = (id: string) => offer(id).text().replaceAll('\u00a0', ' ');
const press = async (id: string) => {
  await button(id).trigger('click');
  await settle();
};
const save = async () => {
  await body().get('[data-slot="quick-action-confirm"]').trigger('click');
  await settle();
};
const posted = (path: string) =>
  calls
    .filter(([p, i]) => p === path && i?.method === 'POST')
    .map(([, i]) => JSON.parse(i?.body as string) as Record<string, unknown>);

describe('the payout of the day (Q-4)', () => {
  it('is offered with its amount and its day, and is not in the field until it is pressed', async () => {
    await open(InflowSheet);
    expect(words('inflow-payout')).toContain('25 декабря');
    expect(words('inflow-payout')).toContain('$ 382,50');
    expect(amount().element.value).toBe('');

    await press('inflow-payout');
    expect(amount().element.value).toBe('382,5');
    expect(words('inflow-payout')).toContain(ru.suggest.taken);
    expect(posted('/inflows')).toEqual([]);

    await save();
    expect(posted('/inflows')).toMatchObject([{ incomeSourceId: SOURCE_ID, amount: '382.5' }]);
  });

  it('can be put right after it is taken', async () => {
    await open(InflowSheet);
    await press('inflow-payout');
    await amount().setValue('380');
    await save();
    expect(posted('/inflows')).toMatchObject([{ amount: '380' }]);
  });

  it('does not press into what the person has typed', async () => {
    await open(InflowSheet);
    await amount().setValue('400');
    expect(words('inflow-payout')).toContain('$ 382,50');
    expect(button('inflow-payout').exists()).toBe(false);
    await amount().setValue('');
    expect(button('inflow-payout').exists()).toBe(true);
  });

  it('that is recorded is not offered again, nor the next one weeks ahead', async () => {
    server.inflows = [got('2026-12-25'), got('2026-12-10')];
    await open(InflowSheet);
    expect(offer('inflow-payout').exists()).toBe(false);
    await input('inflow-date').setValue('2027-01-05');
    await settle();
    expect(words('inflow-payout')).toContain('10 января');
  });

  it('that is late is offered to who is paid once a month', async () => {
    server.sources = [{ ...salary, payDays: [25] }];
    server.inflows = [got('2026-11-25')];
    await open(InflowSheet);
    expect(words('inflow-payout')).toContain('25 декабря');
  });

  it('is not made up for a source without pay days', async () => {
    server.sources = [{ ...salary, payDays: [], grossAmount: '0', netMonthly: '0' }];
    await open(InflowSheet);
    expect(offer('inflow-payout').exists()).toBe(false);
  });

  it('is of the day the inflow is dated', async () => {
    server.inflows = [];
    await open(InflowSheet);
    await input('inflow-date').setValue('2026-11-11');
    await settle();
    expect(words('inflow-payout')).toContain('10 ноября');
  });

  it('goes with its source, and another source offers its own', async () => {
    server.sources = [salary, rent];
    await open(InflowSheet);
    await press('inflow-payout');
    await select('inflow-source').setValue(OTHER);
    await settle();
    expect(amount().element.value).toBe('');
    expect(words('inflow-payout')).toContain('$ 900');
    expect(words('inflow-payout')).toContain('28 декабря');
  });

  it('leaves a typed amount where it is when the source is changed', async () => {
    server.sources = [salary, rent];
    await open(InflowSheet);
    await amount().setValue('400');
    await select('inflow-source').setValue(OTHER);
    await settle();
    expect(amount().element.value).toBe('400');
  });

  describe('over a list saved on the device', () => {
    const { from, to } = payoutWindow(TODAY, TODAY);
    const saveOld = () => {
      const updatedAt = Date.now() - 3_600_000;
      client.setQueryData(INCOME_SOURCES_KEY, [salary], { updatedAt });
      client.setQueryData(inflowsKey({ from, to }), [got('2026-12-10')], { updatedAt });
    };

    it('waits for the fresh one, which may have it recorded already', async () => {
      server.inflows = [got('2026-12-25'), got('2026-12-10')];
      saveOld();
      const answer = Promise.withResolvers<void>();
      server.held['/inflows'] = answer.promise;
      await open(InflowSheet);
      expect(offer('inflow-payout').exists()).toBe(false);
      answer.resolve();
      await settle();
      expect(offer('inflow-payout').exists()).toBe(false);
    });

    it('waits for the sources too: the schedule may be another by now', async () => {
      server.sources = [{ ...salary, payDays: [28], grossAmount: '2000', netMonthly: '1530' }];
      saveOld();
      const answer = Promise.withResolvers<void>();
      server.held['/income-sources'] = answer.promise;
      await open(InflowSheet);
      expect(offer('inflow-payout').exists()).toBe(false);
      answer.resolve();
      await settle();
      expect(words('inflow-payout')).toContain('28 декабря');
      expect(words('inflow-payout')).toContain('$ 1 530');
    });

    it('goes by it with no connection', async () => {
      client = new QueryClient({ defaultOptions: defaultQueryOptions });
      saveOld();
      onlineManager.setOnline(false);
      const down = apiOf(() => Promise.reject(new TypeError('Failed to fetch')));
      const mounted = await mountAt(
        InflowSheet,
        '/',
        down,
        { props: { open: true } },
        false,
        client,
      );
      wrapper = mounted.wrapper as unknown as VueWrapper;
      await vi.waitFor(() => expect(words('inflow-payout')).toContain('25 декабря'), {
        timeout: 4000,
      });
    });

    it('is asked for in the window Home has already', () => {
      expect({ from, to }).toEqual({ from: '2026-11-01', to: '2026-12-31' });
      expect(payoutWindow('2026-11-30', TODAY)).toEqual({ from: '2026-10-01', to: '2026-12-31' });
      expect(payoutWindow('2026-06-30', TODAY)).toEqual({ from: '2026-05-01', to: '2026-07-31' });
    });
  });

  it('is not there for a saved inflow, nor for one being put right', async () => {
    await open(InflowSheet, { inflow: inflowDto });
    expect(offer('inflow-payout').exists()).toBe(false);
    wrapper!.unmount();
    await open(InflowSheet, { draft: { incomeSourceId: SOURCE_ID, amount: '5' } });
    expect(offer('inflow-payout').exists()).toBe(false);
  });
});

/** The two sheets where what arrived is typed beside what was sent. */
const across = [
  {
    what: 'a transfer',
    sheet: TransferSheet as Component,
    props: { fromAccountId: EUR },
    id: 'transfer-hint',
    field: 'transfer-received',
    account: 'transfer-to',
    path: '/transfers',
    key: 'amountReceived',
    saved: {
      transfer: {
        id: USD,
        fromAccountId: EUR,
        toAccountId: USD,
        amountSent: '100',
        amountReceived: '110',
        occurredAt: `${TODAY}T10:00:00.000Z`,
        note: null,
        realisedRate: '1.1',
        fee: null,
      },
    },
  },
  {
    what: 'an inflow',
    sheet: InflowSheet as Component,
    props: {},
    id: 'inflow-hint',
    field: 'inflow-credited',
    account: 'inflow-account',
    path: '/inflows',
    key: 'creditedAmount',
    saved: {
      inflow: {
        ...inflowDto,
        amount: '100',
        currency: 'EUR',
        accountId: USD,
        creditedAmount: '110',
      },
    },
  },
];
describe.each(across)('the amount by the rate, in $what (Q-5)', (c) => {
  const start = async (sum = '100', to = USD) => {
    server.sources = [{ ...salary, currency: 'EUR', payDays: [] }];
    await open(c.sheet, c.props);
    await amount().setValue(sum);
    await select(c.account).setValue(to);
    await settle();
  };

  it('is offered with the day of the rate, and gets into the field by a press', async () => {
    await start();
    expect(words(c.id)).toContain('По курсу на 28 декабря');
    expect(words(c.id)).toContain('≈ $ 116');
    expect(input(c.field).element.value).toBe('');
    await press(c.id);
    expect(input(c.field).element.value).toBe('116');
    await save();
    expect(posted(c.path)).toMatchObject([{ [c.key]: '116' }]);
  });

  it('can be put right after it is taken', async () => {
    await start();
    await press(c.id);
    await input(c.field).setValue('115.5');
    expect(button(c.id).exists()).toBe(false);
    await save();
    expect(posted(c.path)).toMatchObject([{ [c.key]: '115.5' }]);
  });

  it('is in whole cents', async () => {
    await start('0.33');
    expect(words(c.id)).toContain('$ 0,38');
    await press(c.id);
    await save();
    expect(posted(c.path)).toMatchObject([{ [c.key]: '0.38' }]);
  });

  it.each([
    ['2026-12-27', 'По курсу на 27 декабря'],
    ['2026-12-26', 'По старому курсу, от 26 декабря'],
  ])('by a rate of %s says «%s»', async (date, said) => {
    server.rates = [rate('EUR', '1.16', date)];
    await start();
    expect(words(c.id)).toContain(said);
  });

  it('goes by the older of the two rates', async () => {
    server.rates = [rate('EUR', '1.16'), rate('GBP', '1.25', '2026-12-01')];
    await start('100', GBP);
    expect(words(c.id)).toContain('По старому курсу, от 1 декабря');
  });

  it('is not there without a rate, and what is typed is saved', async () => {
    server.rates = [];
    await start();
    expect(offer(c.id).exists()).toBe(false);
    await input(c.field).setValue('117');
    await save();
    expect(posted(c.path)).toMatchObject([{ [c.key]: '117' }]);
  });

  it.each(['taken', 'typed'])(
    'does not carry an amount %s over to another currency',
    async (how) => {
      await start();
      if (how === 'taken') await press(c.id);
      else await input(c.field).setValue('117');
      await select(c.account).setValue(GBP);
      await settle();
      expect(input(c.field).element.value).toBe('');
      expect(words(c.id)).toContain('£ 92,80');
      await save();
      expect(posted(c.path)).toEqual([]);
    },
  );

  it('goes when the amount it was worked out from changes; a typed one stays', async () => {
    await start();
    await press(c.id);
    await amount().setValue('200');
    await settle();
    expect(input(c.field).element.value).toBe('');
    expect(words(c.id)).toContain('$ 232');
    await input(c.field).setValue('230');
    await amount().setValue('201');
    await settle();
    expect(input(c.field).element.value).toBe('230');
  });

  it('is not worked out before the accounts are known', async () => {
    const answer = Promise.withResolvers<void>();
    server.held['/accounts'] = answer.promise;
    server.sources = [{ ...salary, currency: 'EUR', payDays: [] }];
    const draft =
      c.path === '/transfers'
        ? { fromAccountId: EUR, toAccountId: USD, amountSent: '100', amountReceived: '110' }
        : { incomeSourceId: SOURCE_ID, amount: '100', accountId: USD, creditedAmount: '110' };
    await open(c.sheet, { draft });
    expect(offer(c.id).exists()).toBe(false);
    answer.resolve();
    await settle();
    /* The list that came late changed nothing that was written. */
    expect(input(c.field).element.value).toBe('110');
    expect(words(c.id)).toContain('$ 116');
    expect(button(c.id).exists()).toBe(false);
  });

  it('is only text over a saved record', async () => {
    server.sources = [{ ...salary, currency: 'EUR' }];
    await open(c.sheet, c.saved);
    expect(words(c.id)).toContain('$ 116');
    await input(c.field).setValue('');
    expect(button(c.id).exists()).toBe(false);
  });
});

describe('while amounts are hidden', () => {
  it('nothing is offered, and the page is the same whatever the amounts are', async () => {
    const pages: string[] = [];
    for (const [gross, eur] of [
      ['1000', '1.16'],
      ['7777', '0.90'],
    ] as const) {
      const hidden = amountsSwitch(false);
      client.clear();
      server.sources = [{ ...salary, currency: 'EUR', grossAmount: gross, defaultAccountId: USD }];
      server.rates = [rate('EUR', eur)];
      await open(InflowSheet);
      await press('inflow-payout');
      expect(offer('inflow-hint').exists()).toBe(true);
      hidden.value = true;
      await settle();
      expect(offer('inflow-payout').exists()).toBe(false);
      expect(offer('inflow-hint').exists()).toBe(false);
      pages.push(wholePage());
      wrapper!.unmount();
      wrapper = undefined;
      document.body.innerHTML = '';
    }
    expect(pages[0]).toBe(pages[1]);
  });
});
