import { afterEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises } from '@vue/test-utils';
import { QueryClient } from '@tanstack/vue-query';
import { keepToday, todayIso } from '../src/shared/dates/today.js';
import ru from '../src/locales/ru.json';
import InflowSheet from '../src/modules/income/ui/InflowSheet.vue';
import { inflowDto, sourceDto, SOURCE_ID } from './fixtures/income.js';
import { acc, apiOf, cur, json, mountAt } from './fixtures/income-mount.js';
import { pickCurrency } from './fixtures/currency-picker.js';
import { said } from './fixtures/toasts.js';
import { typedBody } from './fixtures/typed-body.js';

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast }) };
});

const USD_ACC = '33333333-3333-4333-8333-333333333333';
const EUR_ACC = '44444444-4444-4444-8444-444444444444';
const GBP_ACC = '55555555-5555-4555-8555-555555555555';
const body = () => new DOMWrapper(document.body);
/** The sheet draws its fields as rows: the testid is on the row, the control is inside it. */
const row = (id: string, control = 'select') => body().get(`[data-testid="${id}"] ${control}`);
const amount = () => body().get('[data-slot="quick-action-amount"] input');
const confirm = () => body().get('[data-slot="quick-action-confirm"]');
const patchBody = (calls: [string, RequestInit | undefined][]) =>
  JSON.parse(
    calls.find(([p, i]) => p === `/inflows/${inflowDto.id}` && i?.method === 'PATCH')?.[1]
      ?.body as string,
  ) as Record<string, unknown>;
const postBodies = (calls: [string, RequestInit | undefined][], path: string) =>
  calls.filter(([p, i]) => p === path && i?.method === 'POST').map(([, i]) => typedBody(i?.body));

/** The fixture's source has no default account; these tests also need one that has. */
type Source = Omit<typeof sourceDto, 'defaultAccountId' | 'activeTo'> & {
  defaultAccountId: string | null;
  activeTo: string | null;
  version?: string;
};

function api(
  calls: [string, RequestInit | undefined][],
  sources: Source[] = [{ ...sourceDto, defaultAccountId: USD_ACC }],
) {
  return apiOf((path, init) => {
    calls.push([path, init]);
    if (path === '/income-sources' && init?.method === 'POST')
      return json(
        { ...sourceDto, id: '77777777-7777-4777-8777-777777777777', name: 'Gift', currency: 'EUR' },
        201,
      );
    if (path === '/income-sources') return json(sources);
    if (path === '/inflows' && init?.method === 'POST') return json(inflowDto, 201);
    if (path.startsWith('/inflows') && init?.method === 'PATCH') return json(inflowDto);
    if (path.startsWith('/inflows') && init?.method === 'DELETE')
      return new Response(null, { status: 204 });
    if (path === '/accounts')
      return json([acc(USD_ACC, 'USD'), acc(EUR_ACC, 'EUR'), acc(GBP_ACC, 'GBP')]);
    return undefined;
  });
}

describe('InflowSheet', () => {
  it('keeps the sheet open on a replayed receipt until the accounts have been read', async () => {
    const held = Promise.withResolvers<void>();
    const serve = api([]);
    let replayed = false;
    let reading = false;
    const fetch = apiOf(async (path, init) => {
      if (path === '/accounts' && replayed) {
        reading = true;
        await held.promise;
      }
      const res = await serve(path, init);
      if (path === '/inflows' && init?.method === 'POST') {
        replayed = true;
        res.headers.set('idempotent-replayed', 'true');
      }
      return res;
    });
    const { wrapper } = await mountAt(InflowSheet, '/', fetch, {
      props: { open: true, sourceId: SOURCE_ID },
    });
    try {
      await flushPromises();
      await amount().setValue('500');
      await confirm().trigger('click');
      await flushPromises();
      expect(reading).toBe(true);
      expect(wrapper.emitted('update:open')).toBeUndefined();
      held.resolve();
      await flushPromises();
      expect(wrapper.emitted('update:open')).toEqual([[false]]);
    } finally {
      held.resolve();
      wrapper.unmount();
    }
  });

  it('keeps No account selected when switching between two sources with newer balances', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const first = { ...sourceDto, defaultAccountId: USD_ACC };
    const second = { ...sourceDto, id: GBP_ACC, name: 'Second', defaultAccountId: EUR_ACC };
    const { wrapper } = await mountAt(InflowSheet, '/', api(calls, [first, second]), {
      props: { open: true, sourceId: SOURCE_ID, day: '2026-08-20' },
    });
    try {
      await flushPromises();
      expect(row('inflow-account').element).toHaveProperty('value', '');
      await row('inflow-source').setValue(GBP_ACC);
      expect(row('inflow-account').element).toHaveProperty('value', '');
      await row('inflow-date', 'input').setValue(todayIso());
      expect(row('inflow-account').element).toHaveProperty('value', EUR_ACC);
    } finally {
      wrapper.unmount();
    }
  });
  it('does not default to crediting a newer balance and explains the choice', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const { wrapper } = await mountAt(InflowSheet, '/', api(calls), {
      props: { open: true, sourceId: SOURCE_ID },
    });
    try {
      await flushPromises();
      await row('inflow-date', 'input').setValue('2026-08-20');
      expect(row('inflow-account').element).toHaveProperty('value', '');
      expect(body().get('[data-testid="inflow-account"]').text()).toContain(
        'Остаток на счёте обновлён позже',
      );
      await amount().setValue('10');
      await confirm().trigger('click');
      await flushPromises();
      expect(postBodies(calls, '/inflows')[0]).not.toHaveProperty('accountId');
    } finally {
      wrapper.unmount();
    }
  });
  it('undo sends the original cutoff and source version only for the receipt that set it', async () => {
    const calls: string[] = [];
    const fetch = apiOf((path, init) => {
      if (path === '/income-sources') return json([{ ...sourceDto, version: 'v1' }]);
      if (path === '/accounts') return json([]);
      if (path === '/inflows' && init?.method === 'POST')
        return json(
          {
            ...inflowDto,
            version: 'v2',
            undoPayday: { previous: '2026-03-25', sourceVersion: 'v3' },
          },
          201,
        );
      if (init?.method === 'DELETE') {
        calls.push(path);
        return new Response(null, { status: 204 });
      }
    });
    const { wrapper } = await mountAt(InflowSheet, '/', fetch, {
      props: { open: true, sourceId: SOURCE_ID, day: '2026-03-28', markThrough: '2026-04-10' },
    });
    try {
      await flushPromises();
      await amount().setValue('10');
      toast.mockClear();
      await confirm().trigger('click');
      await flushPromises();
      toast.mock.calls.at(-1)![1].action.onClick(new MouseEvent('click'));
      await flushPromises();
      expect(calls).toHaveLength(1);
      const params = new URL(calls[0]!, 'http://localhost').searchParams;
      expect(params.get('previous')).toBe('2026-03-25');
      expect(params.get('sourceVersion')).toBe('v3');
    } finally {
      wrapper.unmount();
    }
  });
  it('restores a refused date but never carries it over to another source', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const first = { ...sourceDto, version: 'v2' };
    const second = { ...first, id: GBP_ACC, name: 'Second' };
    const draft = {
      incomeSourceId: SOURCE_ID,
      amount: '9',
      receivedOn: '2026-03-28',
      payday: { date: '2026-04-25', payDays: [10, 25], paidThrough: null, next: '2026-05-10' },
    };
    const { wrapper } = await mountAt(InflowSheet, '/', api(calls, [first, second]), {
      props: { open: true, draft },
    });
    try {
      await flushPromises();
      expect(row('inflow-next-payday').element).toHaveProperty('value', '2026-05-10');
      await row('inflow-source').setValue(GBP_ACC);
      expect(row('inflow-next-payday').element).toHaveProperty('value', '2026-04-10');
    } finally {
      wrapper.unmount();
    }
  });
  it('keeps the next date from Home when entering the true earlier day of a missing payment', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const { wrapper } = await mountAt(
      InflowSheet,
      '/',
      api(calls, [{ ...sourceDto, version: 'v1' }]),
      {
        props: { open: true, sourceId: SOURCE_ID, day: '2026-03-28', markThrough: '2026-04-25' },
      },
    );
    try {
      await flushPromises();
      await row('inflow-date', 'input').setValue('2026-03-25');
      expect(row('inflow-next-payday').element).toHaveProperty('value', '2026-05-10');
      await amount().setValue('99');
      await confirm().trigger('click');
      await flushPromises();
      expect(postBodies(calls, '/inflows')).toMatchObject([
        { receivedOn: '2026-03-25', payday: { date: '2026-04-25', next: '2026-05-10' } },
      ]);
    } finally {
      wrapper.unmount();
    }
  });

  it('names the refused date even when the new schedule has no such day', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const s = { ...sourceDto, version: 'v2', payDays: [7, 22] };
    const draft = {
      incomeSourceId: SOURCE_ID,
      amount: '9',
      receivedOn: '2026-03-28',
      payday: { date: '2026-04-25', payDays: [10, 25], paidThrough: null, next: '2026-05-10' },
    };
    const { wrapper } = await mountAt(InflowSheet, '/', api(calls, [s]), {
      props: { open: true, draft },
    });
    try {
      await flushPromises();
      expect(body().get('[data-testid="payday-unavailable"]').text()).toContain('10 мая');
      await row('inflow-next-payday').setValue('2026-04-22');
      expect(body().find('[data-testid="payday-unavailable"]').exists()).toBe(false);
    } finally {
      wrapper.unmount();
    }
  });

  it('can assign an early receipt to multiple upcoming days without changing its actual date', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const s = { ...sourceDto, version: 'v1' };
    const { wrapper } = await mountAt(InflowSheet, '/', api(calls, [s]), {
      props: { open: true, sourceId: SOURCE_ID, day: '2026-03-28' },
    });
    try {
      await flushPromises();
      const select = row('inflow-next-payday');
      expect(select.element).toHaveProperty('value', '2026-04-10');
      expect(document.querySelector('[data-testid="inflow-payout"]')).not.toBeNull();
      await select.setValue('2026-05-10');
      expect(document.querySelector('[data-testid="inflow-payout"]')).toBeNull();
      await amount().setValue('99');
      await confirm().trigger('click');
      await flushPromises();
      expect(postBodies(calls, '/inflows')).toMatchObject([
        {
          receivedOn: '2026-03-28',
          payday: { date: '2026-04-25', payDays: [10, 25], paidThrough: null },
        },
      ]);
    } finally {
      wrapper.unmount();
    }
  });

  it('can mark the last payment before a source ends even without a date after it', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const s = { ...sourceDto, activeTo: '2026-04-10', version: 'v1' };
    const { wrapper } = await mountAt(InflowSheet, '/', api(calls, [s]), {
      props: { open: true, sourceId: SOURCE_ID, day: '2026-04-06' },
    });
    try {
      await flushPromises();
      const select = row('inflow-next-payday');
      expect(select.element).toHaveProperty('value', '2026-04-10');
      await select.setValue('received');
      await amount().setValue('99');
      await confirm().trigger('click');
      await flushPromises();
      expect(postBodies(calls, '/inflows')).toMatchObject([
        { payday: { date: '2026-04-10', payDays: [10, 25], paidThrough: null } },
      ]);
    } finally {
      wrapper.unmount();
    }
  });

  it.each([true, false])(
    'the plus records a separate receipt with a personal source present: %s',
    async (hasOwn) => {
      const calls: [string, RequestInit | undefined][] = [];
      const other = { ...sourceDto, id: GBP_ACC, name: 'Studio', isPrimary: false, separate: true };
      const types = [{ value: 'inflow', label: 'Поступление' }];
      const { wrapper } = await mountAt(
        InflowSheet,
        '/',
        api(calls, hasOwn ? [other, sourceDto] : [other]),
        {
          props: { open: true, types, type: 'inflow' },
        },
      );
      try {
        await flushPromises();
        const select = row('inflow-source');
        expect(select.element).toHaveProperty('value', hasOwn ? SOURCE_ID : other.id);
        expect(select.get(`option[value="${other.id}"]`).text()).toContain('Отдельно');
        if (hasOwn) await select.setValue(other.id);
        expect(body().find('[data-testid="inflow-account"]').exists()).toBe(false);
        expect(body().find('[data-testid="inflow-payout"]').exists()).toBe(false);
        await amount().setValue('77');
        await confirm().trigger('click');
        await flushPromises();
        const posted = postBodies(calls, '/inflows');
        expect(posted).toMatchObject([{ incomeSourceId: other.id, amount: '77' }]);
        expect(posted[0]).not.toHaveProperty('accountId');
      } finally {
        wrapper.unmount();
      }
    },
  );

  it('offers only personal sources in the pay question sheet', async () => {
    const props = { held: 'Already in the balance', sourceId: SOURCE_ID };
    const other = { ...sourceDto, id: GBP_ACC, isPrimary: false, separate: true };
    const { wrapper } = await mountAt(InflowSheet, '/', api([], [other, sourceDto]), {
      props: { open: true, ...props },
    });
    await flushPromises();
    try {
      const select = row('inflow-source');
      expect(select.find(`option[value="${other.id}"]`).exists()).toBe(false);
      expect(select.element).toHaveProperty('value', SOURCE_ID);
    } finally {
      wrapper.unmount();
    }
  });

  it('does not silently record a personal payment against a reclassified source', async () => {
    const client = new QueryClient();
    const calls: [string, RequestInit | undefined][] = [];
    const other = { ...sourceDto, id: GBP_ACC, isPrimary: false };
    const { wrapper } = await mountAt(
      InflowSheet,
      '/',
      api(calls, [sourceDto, other]),
      {
        props: { open: true, sourceId: SOURCE_ID, held: 'Already in the balance' },
      },
      false,
      client,
    );
    try {
      await flushPromises();
      await amount().setValue('77');
      client.setQueryData(
        ['income-sources'],
        [{ ...sourceDto, isPrimary: false, separate: true }, other],
      );
      await flushPromises();
      await confirm().trigger('click');
      await flushPromises();
      expect(postBodies(calls, '/inflows')).toEqual([]);
      expect(body().text()).toContain('Выберите другой источник');
      await row('inflow-source').setValue(other.id);
      await confirm().trigger('click');
      await flushPromises();
      expect(postBodies(calls, '/inflows')).toMatchObject([
        { incomeSourceId: other.id, amount: '77' },
      ]);
    } finally {
      wrapper.unmount();
    }
  });

  it('drops the usual account when changing to a separate source', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const other = { ...sourceDto, id: GBP_ACC, isPrimary: false, separate: true };
    const { wrapper } = await mountAt(
      InflowSheet,
      '/',
      api(calls, [{ ...sourceDto, defaultAccountId: USD_ACC }, other]),
      { props: { open: true, sourceId: SOURCE_ID } },
    );
    await flushPromises();
    expect(row('inflow-account').element).toHaveProperty('value', USD_ACC);
    await row('inflow-source').setValue(other.id);
    expect(body().find('[data-testid="inflow-account"]').exists()).toBe(false);
    await amount().setValue('77');
    await confirm().trigger('click');
    await flushPromises();
    const [input] = postBodies(calls, '/inflows');
    expect(input).toMatchObject({ incomeSourceId: other.id });
    expect(input).not.toHaveProperty('accountId');
    wrapper.unmount();
  });
  /**
   * The "+" writes an inflow as one of its kinds of operation, so the form is
   * the same quick-action sheet as its neighbours: the amount first, the
   * segment under it, the rows inside the sheet's own padding.
   */
  it('is a quick-action sheet with the kind of operation as its segment', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const types = [
      { value: 'expense', label: 'Расход' },
      { value: 'inflow', label: 'Поступление' },
    ];
    const { wrapper } = await mountAt(InflowSheet, '/', api(calls), {
      props: { open: true, sourceId: SOURCE_ID, types, type: 'inflow' },
    });
    await flushPromises();
    const sheet = body().get('[data-slot="quick-action-sheet"]');
    expect(sheet.attributes('data-testid')).toBe('inflow-form');
    expect(sheet.find('[data-testid="inflow-account"]').exists()).toBe(true);
    expect(body().get('[data-slot="quick-action-amount"] label').text()).toContain('USD');
    await body().get('[data-testid="segment-expense"]').trigger('click');
    expect(wrapper.emitted('update:type')?.at(-1)).toEqual(['expense']);
    wrapper.unmount();
  });

  it("defaults to the source's account, asks for the credited amount only across currencies, and posts both", async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const { wrapper } = await mountAt(InflowSheet, '/', api(calls), {
      props: { open: true, sourceId: SOURCE_ID },
    });
    await flushPromises();
    expect((row('inflow-account').element as HTMLSelectElement).value).toBe(USD_ACC);
    expect(body().find('[data-testid="inflow-credited"] input').exists()).toBe(false);

    await row('inflow-account').setValue(EUR_ACC);
    await amount().setValue('116');
    expect(body().find('[data-testid="inflow-credited"] input').exists()).toBe(true);
    // 116 USD at 1 EUR = 1.16 USD
    expect(body().get('[data-testid="inflow-hint"]').text()).toContain('100');
    await body().get('[data-testid="inflow-credited"] input').setValue('98');
    expect(body().get('[data-testid="inflow-rate"]').text()).toContain('1 USD = 0,8448 EUR');

    await confirm().trigger('click');
    await flushPromises();
    const [posted] = postBodies(calls, '/inflows');
    expect(posted).toMatchObject({
      incomeSourceId: SOURCE_ID,
      amount: '116',
      accountId: EUR_ACC,
      creditedAmount: '98',
    });
    // Untouched, it is still the day the person saw: the server's own is another one near midnight.
    expect(posted).toHaveProperty('receivedOn', todayIso());
    expect(wrapper.emitted('update:open')?.at(-1)).toEqual([false]);
    wrapper.unmount();
  });

  it('starts on the day the caller knows the money came on, and sends it', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const { wrapper } = await mountAt(InflowSheet, '/', api(calls, [sourceDto]), {
      props: { open: true, sourceId: SOURCE_ID, day: '2026-09-04' },
    });
    await flushPromises();
    expect((row('inflow-date', 'input').element as HTMLInputElement).value).toBe('2026-09-04');
    await amount().setValue('500');
    await confirm().trigger('click');
    await flushPromises();
    expect(postBodies(calls, '/inflows')[0]).toHaveProperty('receivedOn', '2026-09-04');
    wrapper.unmount();
  });

  it.each([
    { day: '2026-09-04', before: '2026-09-04', after: '2026-09-04' },
    { day: undefined, before: '2026-09-10', after: '2026-09-11' },
  ])('left open over midnight, is on $after for the day $day', async ({ day, before, after }) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 8, 10, 23, 59));
    const stop = keepToday();
    try {
      const { wrapper } = await mountAt(InflowSheet, '/', api([], [sourceDto]), {
        props: { open: true, sourceId: SOURCE_ID, ...(day ? { day } : {}) },
      });
      await flushPromises();
      const date = () => (row('inflow-date', 'input').element as HTMLInputElement).value;
      expect(date()).toBe(before);
      vi.setSystemTime(new Date(2026, 8, 11, 0, 1));
      window.dispatchEvent(new Event('focus'));
      await flushPromises();
      expect(date()).toBe(after);
      wrapper.unmount();
    } finally {
      stop();
      vi.useRealTimers();
    }
  });

  it('records an inflow without an account, and sends the date once it was touched', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const { wrapper } = await mountAt(InflowSheet, '/', api(calls, [sourceDto]), {
      props: { open: true, sourceId: SOURCE_ID },
    });
    await flushPromises();
    await amount().setValue('500');
    const date = row('inflow-date', 'input');
    await date.setValue('2026-09-01');
    await confirm().trigger('click');
    await flushPromises();
    const [posted] = postBodies(calls, '/inflows');
    // The currency it was typed in goes with it: by the time a parked one is
    // sent, its source may be in another.
    expect(posted).toEqual({
      currency: 'USD',
      incomeSourceId: SOURCE_ID,
      amount: '500',
      receivedOn: '2026-09-01',
      note: null,
    });
    wrapper.unmount();
  });

  it.each([
    ['2026-11', true],
    [null, false],
  ])('says of a month closed since whether its result has changed: %s', async (month, told) => {
    const fetch = apiOf((path, init) => {
      if (path === '/inflows' && init?.method === 'POST')
        return json({ ...inflowDto, closedMonth: month }, 201);
      if (path === '/income-sources') return json([sourceDto]);
      return path === '/accounts' ? json([acc(USD_ACC, 'USD')]) : undefined;
    });
    const { wrapper } = await mountAt(InflowSheet, '/', fetch, {
      props: { open: true, sourceId: SOURCE_ID },
    });
    await flushPromises();
    await amount().setValue('500');
    toast.mockClear();
    await confirm().trigger('click');
    await flushPromises();
    const [, options] = toast.mock.calls.at(-1) as [unknown, { description: () => string }];
    expect(options.description()).toContain('На счёт не зачислено.');
    const words =
      'Ноябрь 2026 уже закрыт. В его итогах выросли «Поступило» и «Ушло», остатки прежние.';
    expect(options.description().includes(words)).toBe(told);
    wrapper.unmount();
  });

  it('creates a source on the fly — no gross, no pay days — and records against it', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const { wrapper } = await mountAt(InflowSheet, '/', api(calls), { props: { open: true } });
    await flushPromises();
    await row('inflow-source').setValue('__new__');
    await row('inflow-new-name', 'input').setValue('Gift');
    await pickCurrency(body().get('[data-testid="inflow-new-currency"]').element, 'EUR');
    await amount().setValue('50');
    await confirm().trigger('click');
    await flushPromises();
    expect(postBodies(calls, '/income-sources')[0]).toMatchObject({
      name: 'Gift',
      currency: 'EUR',
      grossAmount: '0',
      payDays: [],
      isPrimary: false,
      taxRate: '0',
      commissionRate: '0',
    });
    expect(postBodies(calls, '/inflows')[0]).toMatchObject({
      incomeSourceId: '77777777-7777-4777-8777-777777777777',
      amount: '50',
    });
    wrapper.unmount();
  });

  /* «С неё начинаются новые записи»: the fixture's main currency is the euro. */
  it.each([
    ['the main currency', ['USD', 'EUR'], 'EUR'],
    ['the first of the list where the main one is not on it', ['GBP', 'USD'], 'GBP'],
  ])('starts a new source in %s', async (_what, list, code) => {
    const calls: [string, RequestInit | undefined][] = [];
    const rest = api(calls);
    const { wrapper } = await mountAt(
      InflowSheet,
      '/',
      async (path, init) =>
        path === '/me/currencies' ? json(list.map((c) => cur(c))) : rest(path, init),
      { props: { open: true } },
    );
    await flushPromises();
    await row('inflow-source').setValue('__new__');
    await row('inflow-new-name', 'input').setValue('Gift');
    await amount().setValue('50');
    await confirm().trigger('click');
    await flushPromises();
    expect(postBodies(calls, '/income-sources')[0]).toMatchObject({ currency: code });
    wrapper.unmount();
  });

  it('begins a new source in the main currency again the next time it opens', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const { wrapper } = await mountAt(InflowSheet, '/', api(calls), { props: { open: true } });
    await flushPromises();
    const currency = () => body().get('[data-testid="inflow-new-currency"]');
    await row('inflow-source').setValue('__new__');
    expect(currency().text()).toContain('EUR');
    await pickCurrency(currency().element, 'RUB');
    expect(currency().text()).toContain('RUB');

    await wrapper.setProps({ open: false });
    await flushPromises();
    await wrapper.setProps({ open: true });
    await flushPromises();
    await row('inflow-source').setValue('__new__');
    await row('inflow-new-name', 'input').setValue('Gift');
    await amount().setValue('50');
    await confirm().trigger('click');
    await flushPromises();
    expect(postBodies(calls, '/income-sources')[0]).toMatchObject({ currency: 'EUR' });
    wrapper.unmount();
  });

  it('holds a new source back until there is a currency to write it in', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const rest = api(calls);
    const list = Promise.withResolvers<Response>();
    const { wrapper } = await mountAt(
      InflowSheet,
      '/',
      (path, init) => (path === '/me/currencies' ? list.promise : rest(path, init)),
      { props: { open: true } },
    );
    await flushPromises();
    await row('inflow-source').setValue('__new__');
    await row('inflow-new-name', 'input').setValue('Gift');
    await amount().setValue('50');
    await confirm().trigger('click');
    await flushPromises();
    expect(postBodies(calls, '/income-sources')).toEqual([]);
    expect(body().get('[data-slot="quick-action-amount"]').text()).toContain(
      ru.form.currencyRequired,
    );

    list.resolve(json([cur('USD'), cur('EUR')]));
    await flushPromises();
    await confirm().trigger('click');
    await flushPromises();
    expect(postBodies(calls, '/income-sources')[0]).toMatchObject({ currency: 'EUR' });
    wrapper.unmount();
  });

  it('edits an existing inflow, and says in its own words why a frozen one cannot change', async () => {
    toast.mockClear();
    const calls: [string, RequestInit | undefined][] = [];
    const credited = { ...inflowDto, accountId: USD_ACC, creditedAmount: '500' };
    const fetch = apiOf((path, init) => {
      calls.push([path, init]);
      if (init?.method === 'PATCH') return json({ code: 'inflow_not_latest', message: 'x' }, 409);
      if (path === '/income-sources') return json([sourceDto]);
      if (path === '/accounts') return json([acc(USD_ACC, 'USD')]);
      return undefined;
    });
    const { wrapper } = await mountAt(InflowSheet, '/', fetch, {
      props: { open: true, inflow: credited },
    });
    await flushPromises();
    expect((amount().element as HTMLInputElement).value).toBe('500');
    expect(row('inflow-source').attributes('disabled')).toBeDefined();
    await amount().setValue('600');
    await confirm().trigger('click');
    await flushPromises();
    expect(calls.some(([p, i]) => p === `/inflows/${inflowDto.id}` && i?.method === 'PATCH')).toBe(
      true,
    );
    expect(said(toast).join()).toContain('самое свежее');
    expect(wrapper.emitted('update:open')).toBeUndefined();
    wrapper.unmount();
  });

  it('drops a credited amount typed for another account, and waits for the new one', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const { wrapper } = await mountAt(InflowSheet, '/', api(calls), {
      props: { open: true, sourceId: SOURCE_ID },
    });
    await flushPromises();
    await amount().setValue('116');
    await row('inflow-account').setValue(EUR_ACC);
    await body().get('[data-testid="inflow-credited"] input').setValue('98');
    expect(
      (body().get('[data-testid="inflow-credited"] input').element as HTMLInputElement).value,
    ).toBe('98');

    await row('inflow-account').setValue(GBP_ACC);
    await flushPromises();
    // 98 was typed in euros; nothing of it may travel as pounds.
    expect(
      (body().get('[data-testid="inflow-credited"] input').element as HTMLInputElement).value,
    ).toBe('');
    await confirm().trigger('click');
    await flushPromises();
    expect(postBodies(calls, '/inflows')).toEqual([]);
    expect(body().get('[data-testid="inflow-credited"]').text()).toContain(
      ru.inflows.creditedRequired,
    );
    wrapper.unmount();
  });

  it('will not record an amount that is zero however it is written', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const { wrapper } = await mountAt(InflowSheet, '/', api(calls), {
      props: { open: true, sourceId: SOURCE_ID },
    });
    await flushPromises();
    await amount().setValue('0.00');
    await confirm().trigger('click');
    await flushPromises();
    expect(postBodies(calls, '/inflows')).toEqual([]);
    expect(body().get('[data-slot="quick-action-amount"]').text()).toContain(
      ru.form.amountPositive,
    );
    wrapper.unmount();
  });

  it('keeps both stored amounts and the rate on a note edit, but rejects new excess digits', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const inflow = {
      ...inflowDto,
      amount: '12.3456',
      accountId: EUR_ACC,
      creditedAmount: '13.4567',
      realisedRateToUsd: '1.23456789012',
    };
    const { wrapper } = await mountAt(InflowSheet, '/', api(calls, [sourceDto]), {
      props: { open: true, inflow },
    });
    try {
      await flushPromises();
      let credit = body().get('[data-testid="inflow-credited"] input');
      let rate = body().get('[data-testid="inflow-usd-rate"] input');
      expect(credit.attributes('aria-invalid')).not.toBe('true');
      expect(rate.attributes('aria-invalid')).not.toBe('true');
      await body().get('input[maxlength="1000"]').setValue('Updated');
      await confirm().trigger('click');
      await flushPromises();
      expect(patchBody(calls)).toEqual({ note: 'Updated' });
      const patches = () => calls.filter(([, init]) => init?.method === 'PATCH').length;
      /* The sheet closes on a save; opened on the record again, it asks the same of new digits. */
      await wrapper.setProps({ open: false });
      await wrapper.setProps({ open: true });
      await flushPromises();
      credit = body().get('[data-testid="inflow-credited"] input');
      rate = body().get('[data-testid="inflow-usd-rate"] input');
      await credit.setValue('13.4568');
      await confirm().trigger('click');
      await flushPromises();
      expect(patches()).toBe(1);
      await credit.setValue('13.45');
      await rate.setValue('1.23456789013');
      await confirm().trigger('click');
      await flushPromises();
      expect(patches()).toBe(1);
      await rate.setValue('1.2345678901');
      await confirm().trigger('click');
      await flushPromises();
      expect(patches()).toBe(2);
    } finally {
      wrapper.unmount();
    }
  });

  it('sends the credited amount with a new amount of a credited inflow, and leaves its account alone', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const credited = { ...inflowDto, accountId: EUR_ACC, creditedAmount: '98' };
    const { wrapper } = await mountAt(InflowSheet, '/', api(calls, [sourceDto]), {
      props: { open: true, inflow: credited },
    });
    await flushPromises();
    // The prefilled credited amount survives the account list arriving.
    expect(
      (body().get('[data-testid="inflow-credited"] input').element as HTMLInputElement).value,
    ).toBe('98');
    await amount().setValue('600');
    await body().get('[data-testid="inflow-credited"] input').setValue('510');
    await confirm().trigger('click');
    await flushPromises();
    // The API refuses one without the other across currencies; the account nobody touched stays as it is there.
    expect(patchBody(calls)).toEqual({ amount: '600', creditedAmount: '510' });
    wrapper.unmount();
  });

  it('un-credits an inflow by sending a null account, and no credited amount with it', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const credited = { ...inflowDto, accountId: EUR_ACC, creditedAmount: '98' };
    const { wrapper } = await mountAt(InflowSheet, '/', api(calls, [sourceDto]), {
      props: { open: true, inflow: credited },
    });
    await flushPromises();
    await row('inflow-account').setValue('');
    await confirm().trigger('click');
    await flushPromises();
    const patched = patchBody(calls);
    expect(patched).toMatchObject({ accountId: null });
    expect(patched).not.toHaveProperty('creditedAmount');
    wrapper.unmount();
  });

  describe('a new inflow whose currency changes under a typed amount', () => {
    const EUR_SOURCE = {
      ...sourceDto,
      id: '99999999-9999-4999-8999-999999999999',
      name: 'Lessons',
      currency: 'EUR',
    };
    const typed = () => (amount().element as HTMLInputElement).value;
    const mounted: { unmount(): void }[] = [];
    afterEach(() => {
      for (const w of mounted.splice(0)) w.unmount();
    });

    it('empties the amount when the same source turns out to be in another', async () => {
      const calls: [string, RequestInit | undefined][] = [];
      const sources: Source[] = [{ ...sourceDto }];
      const client = new QueryClient();
      const props = { open: true, sourceId: SOURCE_ID };
      const { wrapper } = await mountAt(
        InflowSheet,
        '/',
        api(calls, sources),
        { props },
        false,
        client,
      );
      mounted.push(wrapper);
      await flushPromises();
      await amount().setValue('100');
      sources[0]!.currency = 'EUR';
      await client.invalidateQueries();
      await flushPromises();
      expect(typed()).toBe('');
      expect(body().get('[data-slot="quick-action-amount"]').text()).toMatch(
        /Сумма была \$\s100,00\sUSD\. Введите её в EUR\./,
      );
      await confirm().trigger('click');
      await flushPromises();
      expect(postBodies(calls, '/inflows')).toEqual([]);
      await amount().setValue('90');
      await confirm().trigger('click');
      await flushPromises();
      expect(postBodies(calls, '/inflows')).toMatchObject([{ amount: '90', currency: 'EUR' }]);
    });

    it('keeps it when the person chooses another source: the amount is often typed first', async () => {
      const calls: [string, RequestInit | undefined][] = [];
      const { wrapper } = await mountAt(InflowSheet, '/', api(calls, [sourceDto, EUR_SOURCE]), {
        props: { open: true, sourceId: SOURCE_ID },
      });
      mounted.push(wrapper);
      await flushPromises();
      await amount().setValue('100');
      await row('inflow-source').setValue(EUR_SOURCE.id);
      await flushPromises();
      expect(typed()).toBe('100');
      await confirm().trigger('click');
      await flushPromises();
      expect(postBodies(calls, '/inflows')).toMatchObject([
        { incomeSourceId: EUR_SOURCE.id, amount: '100', currency: 'EUR' },
      ]);
    });
  });

  /*
   * Opened over a balance that may hold the money already (Home). Credited, it would lie
   * on the account twice, and what has gone since the close would not move.
   */
  it.each([
    { held: 'Если деньги уже в остатке, счёт не нужен.', account: '' },
    { held: undefined, account: USD_ACC },
  ])('puts the usual account in, or says why it does not: $held', async (row_) => {
    const calls: [string, RequestInit | undefined][] = [];
    const { wrapper } = await mountAt(InflowSheet, '/', api(calls), {
      props: { open: true, sourceId: SOURCE_ID, held: row_.held },
    });
    await flushPromises();
    const field = () => row('inflow-account').element as HTMLSelectElement;
    /* The line is read with the field, and an ordinary form has none. */
    const said = () =>
      (field().getAttribute('aria-describedby') ?? '')
        .split(' ')
        .map((id) => document.getElementById(id)?.textContent?.trim())
        .join(' ')
        .trim();
    expect(field().value).toBe(row_.account);
    expect(said()).toBe(row_.held ?? '');
    await row('inflow-source').setValue(SOURCE_ID);
    expect(field().value).toBe(row_.account);
    expect(said()).toBe(row_.held ?? '');
    wrapper.unmount();
  });

  describe('opened with an inflow the server refused', () => {
    /** Unmounted after each test, passed or failed: a sheet left open would answer the next test's queries. */
    const mounted: { unmount(): void }[] = [];
    afterEach(() => {
      for (const w of mounted.splice(0)) w.unmount();
    });
    const draft = {
      incomeSourceId: SOURCE_ID,
      amount: '116',
      receivedOn: '2026-09-01',
      accountId: EUR_ACC,
      creditedAmount: '98',
      note: 'Аванс',
    };
    const value = (el: { element: Element }) => (el.element as HTMLInputElement).value;

    it('shows what it held and sends it as a new inflow', async () => {
      const calls: [string, RequestInit | undefined][] = [];
      const { wrapper } = await mountAt(InflowSheet, '/', api(calls), {
        props: { open: true, draft },
      });
      mounted.push(wrapper);
      await flushPromises();

      expect(value(row('inflow-source'))).toBe(SOURCE_ID);
      expect(value(amount())).toBe('116');
      expect(value(row('inflow-date', 'input'))).toBe('2026-09-01');
      expect(value(row('inflow-account'))).toBe(EUR_ACC);
      expect(value(body().get('[data-testid="inflow-credited"] input'))).toBe('98');

      await confirm().trigger('click');
      await flushPromises();
      expect(postBodies(calls, '/inflows')).toEqual([{ ...draft, currency: 'USD' }]);
      expect(wrapper.emitted('saved')).toHaveLength(1);
    });

    it("keeps it off the source's usual account when it was not credited", async () => {
      // The list of unsaved writes has the sources by the time it opens the
      // sheet; the source's usual account is known, and still not the answer.
      const calls: [string, RequestInit | undefined][] = [];
      const { wrapper } = await mountAt(InflowSheet, '/', api(calls), {
        props: { open: false, draft: { incomeSourceId: SOURCE_ID, amount: '500' } },
      });
      mounted.push(wrapper);
      await flushPromises();
      await wrapper.setProps({ open: true });
      await flushPromises();

      expect(value(row('inflow-account'))).toBe('');
      await confirm().trigger('click');
      await flushPromises();
      expect(postBodies(calls, '/inflows')).toEqual([
        {
          incomeSourceId: SOURCE_ID,
          amount: '500',
          currency: 'USD',
          receivedOn: todayIso(),
          note: null,
        },
      ]);
    });

    it('forgets the credited amount once the person picks another source', async () => {
      // The draft's source is gone, which may be why it was refused. The person
      // picks another; its usual account is the same one, its currency is not.
      const GONE_SOURCE = '88888888-8888-4888-8888-888888888888';
      const calls: [string, RequestInit | undefined][] = [];
      const { wrapper } = await mountAt(
        InflowSheet,
        '/',
        api(calls, [{ ...sourceDto, defaultAccountId: EUR_ACC }]),
        { props: { open: false, draft: { ...draft, incomeSourceId: GONE_SOURCE } } },
      );
      mounted.push(wrapper);
      await flushPromises();
      await wrapper.setProps({ open: true });
      await flushPromises();
      expect(value(body().get('[data-testid="inflow-credited"] input'))).toBe('98');

      await row('inflow-source').setValue(SOURCE_ID);
      await flushPromises();
      expect(value(row('inflow-account'))).toBe(EUR_ACC);
      expect(value(body().get('[data-testid="inflow-credited"] input'))).toBe('');
    });

    /** Refused in lari; on another device its source has moved to dollars since. */
    const inLari = { ...draft, currency: 'GEL', accountId: GBP_ACC, realisedRateToUsd: '0.37' };
    it.each([true, false])(
      'does not carry an amount over to the currency its source is in now (open at once: %s)',
      async (open) => {
        const calls: [string, RequestInit | undefined][] = [];
        const { wrapper } = await mountAt(InflowSheet, '/', api(calls), {
          props: { open, draft: inLari },
        });
        mounted.push(wrapper);
        await flushPromises();
        if (!open) await wrapper.setProps({ open: true });
        await flushPromises();

        const field = body().get('[data-slot="quick-action-amount"]');
        expect(value(amount())).toBe('');
        expect(field.text()).toMatch(/Сумма была ლ\s116,00\sGEL\. Введите её в USD\./);
        await confirm().trigger('click');
        await flushPromises();
        expect(postBodies(calls, '/inflows')).toEqual([]);
        expect(field.text()).toMatch(/116,00\sGEL/);

        // What was worked out from the lari goes too: what reached the account, and the rate.
        await amount().setValue('43');
        expect(field.text()).not.toContain('GEL');
        await body().get('[data-testid="inflow-credited"] input').setValue('32');
        await confirm().trigger('click');
        await flushPromises();
        expect(postBodies(calls, '/inflows')).toEqual([
          {
            incomeSourceId: SOURCE_ID,
            amount: '43',
            currency: 'USD',
            receivedOn: '2026-09-01',
            accountId: GBP_ACC,
            creditedAmount: '32',
            note: 'Аванс',
          },
        ]);
      },
    );

    it('asks for the amount again when the person takes it to a source in another currency', async () => {
      const calls: [string, RequestInit | undefined][] = [];
      const other = { ...sourceDto, id: '99999999-9999-4999-8999-999999999999', currency: 'EUR' };
      const { wrapper } = await mountAt(InflowSheet, '/', api(calls, [sourceDto, other]), {
        props: { open: true, draft: { ...draft, currency: 'USD' } },
      });
      mounted.push(wrapper);
      await flushPromises();
      expect(value(amount())).toBe('116');
      await row('inflow-source').setValue(other.id);
      await flushPromises();
      expect(value(amount())).toBe('');
      expect(body().get('[data-slot="quick-action-amount"]').text()).toMatch(/116,00.*EUR/);

      // Back in the currency it was said in, it is what it was.
      await row('inflow-source').setValue(SOURCE_ID);
      await flushPromises();
      expect(value(amount())).toBe('116');
    });

    it('does not say it saved when it is refused again', async () => {
      const calls: [string, RequestInit | undefined][] = [];
      const refusing = apiOf((path, init) => {
        calls.push([path, init]);
        if (path === '/inflows' && init?.method === 'POST')
          return json({ code: 'NOT_FOUND', message: 'Account not found' }, 404);
        if (path === '/income-sources') return json([sourceDto]);
        if (path === '/accounts') return json([acc(USD_ACC, 'USD'), acc(EUR_ACC, 'EUR')]);
        return undefined;
      });
      const { wrapper } = await mountAt(InflowSheet, '/', refusing, {
        props: { open: true, draft },
      });
      mounted.push(wrapper);
      await flushPromises();
      await confirm().trigger('click');
      await flushPromises();

      expect(postBodies(calls, '/inflows')).toHaveLength(1);
      expect(wrapper.emitted('saved')).toBeUndefined();
    });
  });
});
