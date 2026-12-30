import { QueryClient, dehydrate, hydrate, onlineManager } from '@tanstack/vue-query';
import { defaultQueryOptions } from '../src/app/query';
import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { leaks } from '@magermoney/ui/test/leaks';
import { amountsSwitch } from './fixtures/hidden-amounts';
import { INCOME_SOURCES_KEY, inflowsKey } from '@/modules/income';
import { ratesKey, resetDisplayCurrency, useDisplayCurrency } from '@/modules/rates';
import { PRIVACY_KEY } from '@/shared/privacy';
import { mountAt, json } from './fixtures/income-mount';
import { closeApi, source, inflow, type CloseData } from './fixtures/snapshots';
import IncomeHistoryPage from '@/modules/savings/ui/IncomeHistoryPage.vue';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T12:00:00Z'));
  resetDisplayCurrency();
});
afterEach(() => {
  onlineManager.setOnline(true);
  vi.useRealTimers();
  localStorage.clear();
});
async function display(code: string) {
  useDisplayCurrency().set(code);
  await flushPromises();
}
async function history(data: CloseData, legacy: () => Response = () => json([])) {
  const api = closeApi(data, (path) => (path === '/legacy-income' ? legacy() : undefined));
  const result = await mountAt(
    IncomeHistoryPage,
    '/results/income',
    api.fetch,
    { global: { provide: { [PRIVACY_KEY as symbol]: {} } } },
    true,
  );
  await flushPromises();
  return result;
}
it('reports own and separate receipts by calendar year even before the first close, and masks both', async () => {
  const hidden = amountsSwitch();
  const other = {
    ...source,
    id: 'b4444444-4444-4444-8444-444444444444',
    isPrimary: false,
    separate: true,
    name: 'Studio',
  };
  const { wrapper } = await history({
    snapshots: [],
    sources: [source, other],
    inflows: [
      {
        ...inflow('f6666666-6666-4666-8666-666666666666', '2026-12-15', '380000', 'EUR'),
        incomeSourceId: other.id,
      },
      inflow('f7777777-7777-4777-8777-777777777777', '2026-01-01', '712300'),
      inflow('f8888888-8888-4888-8888-888888888888', '2022-12-31', '1200'),
    ],
  });
  const section = wrapper.get('[data-testid="income-history"]');
  const read = () => section.text().replace(/\s/g, '');
  expect(read()).toMatch(/2026.*1187300.*712300.*Studio.*475000/);
  hidden.value = true;
  await flushPromises();
  expect(leaks(document, ['712300', '475000', '1187300'])).toEqual([]);
  expect(read()).not.toMatch(/712300|475000|1187300/);
  hidden.value = false;
  await section.get('[data-testid=income-year]').setValue('2022');
  await flushPromises();
  expect(read()).toContain('1200');
  expect(read()).not.toContain('712300');
  wrapper.unmount();
});

it('reads the sheet alone, drops geometry, rates and amounts on hide and restores them on reveal', async () => {
  const hidden = amountsSwitch();
  const { wrapper } = await history({ snapshots: [] }, () =>
    json([
      {
        month: '2020-06-01',
        usd: '189720',
        rub: '18972000',
        // The importer assigned this month a rounding cent (ADR 0039).
        eur: '158100.01',
        usdRub: '100',
        eurUsd: '1.2',
      },
    ]),
  );
  expect(
    wrapper.get('[data-testid=income-history]').find('[aria-label="Валюта показа"]').exists(),
  ).toBe(false);
  await display('EUR');
  expect(wrapper.get('[data-testid=income-total]').text().replace(/\s/g, '')).toContain(
    '158100,01',
  );
  expect(wrapper.text()).toMatch(/Средний курс за 2020 год.*120/);
  await display('USD');
  expect(wrapper.text()).toContain('Июнь');
  expect(wrapper.text()).toContain('Нет данных');
  expect(wrapper.get('[role=slider]').attributes('aria-valuenow')).toBe('2020');
  hidden.value = true;
  await flushPromises();
  expect(wrapper.find('[role=slider]').exists()).toBe(false);
  expect(leaks(document, ['189720', '158100', '18972000'])).toEqual([]);
  expect(wrapper.text()).not.toContain('Средний курс');
  hidden.value = false;
  await flushPromises();
  expect(wrapper.text().replace(/\s/g, '')).toContain('189720');
  wrapper.unmount();
});
it('distinguishes a failed read from an empty book and retries', async () => {
  amountsSwitch();
  let failed = true;
  const { wrapper } = await history({ snapshots: [] }, () => (failed ? json({}, 503) : json([])));
  expect(wrapper.text()).toContain('Не удалось загрузить доходы');
  failed = false;
  await wrapper.get('main button').trigger('click');
  await flushPromises();
  expect(wrapper.text()).toContain('Поступлений пока нет');
  wrapper.unmount();
});

it('does not make the all-time total out of just what can be priced', async () => {
  amountsSwitch();
  const { wrapper } = await history(
    {
      snapshots: [],
      history: [],
      inflows: [inflow('f7777777-7777-4777-8777-777777777777', '2026-03-01', '400', 'EUR')],
    },
    () =>
      json([
        { month: '2023-02-01', usd: '20', rub: '1600', eur: '16', usdRub: '80', eurUsd: '1.25' },
      ]),
  );
  expect(wrapper.text()).toContain('Нет курса на дату поступления');
  expect(wrapper.find('[data-testid=income-total]').exists()).toBe(false);
  await wrapper.get('[data-testid=income-year]').setValue('2023');
  expect(wrapper.get('[data-testid=income-total]').text()).toContain('20,00');
  await display('GBP');
  expect(wrapper.text()).toContain('Суммы из таблицы есть только в USD, EUR и RUB');
  expect(wrapper.find('[data-testid=income-total]').exists()).toBe(false);
  expect(wrapper.get('[role=slider]').attributes('aria-valuetext')).toContain('USD, EUR');
  wrapper.unmount();
});

it('does not disclose relative sizes in the masked page', async () => {
  amountsSwitch(true);
  async function read(usd: string) {
    const { wrapper } = await history({ snapshots: [] }, () =>
      json(
        ['2022', '2023'].flatMap((year) =>
          Array.from({ length: 12 }, (_, i) => ({
            month: year + '-' + String(i + 1).padStart(2, '0') + '-01',
            usd: year === '2022' ? '400000' : usd,
            rub: '900000',
            eur: '330000',
            usdRub: '70',
            eurUsd: '1.25',
          })),
        ),
      ),
    );
    const html = wrapper.get('[data-testid=income-history]').html();
    expect(html).toContain('Сумма скрыта');
    wrapper.unmount();
    return html;
  }
  expect(await read('123456')).toBe(await read('987654'));
});

it('opens both parts of the history from the persisted cache without a network', async () => {
  amountsSwitch();
  const { fetch } = closeApi(
    {
      snapshots: [],
      inflows: [inflow('f7777777-7777-4777-8777-777777777777', '2026-03-01', '400')],
    },
    (path) =>
      path === '/legacy-income'
        ? json([
            {
              month: '2023-02-01',
              usd: '20',
              rub: '1600',
              eur: '16',
              usdRub: '80',
              eurUsd: '1.25',
            },
          ])
        : undefined,
  );
  const client = () => new QueryClient({ defaultOptions: defaultQueryOptions });
  const first = client();
  const options = { global: { provide: { [PRIVACY_KEY as symbol]: {} } } };
  const online = await mountAt(IncomeHistoryPage, '/results/income', fetch, options, true, first);
  await flushPromises();
  expect(online.wrapper.get('[data-testid=income-total]').text()).toContain('400,00');
  online.wrapper.unmount();
  const offline = client();
  hydrate(offline, JSON.parse(JSON.stringify(dehydrate(first))));
  onlineManager.setOnline(false);
  vi.setSystemTime(new Date('2026-12-17T09:00:00Z'));
  const { wrapper } = await mountAt(
    IncomeHistoryPage,
    '/results/income',
    async () => {
      throw new TypeError('Failed to fetch');
    },
    options,
    true,
    offline,
  );
  await flushPromises();
  expect(wrapper.get('[data-testid=income-total]').text()).toContain('400,00');
  expect(wrapper.text()).toContain('420,00');
  await wrapper.get('[data-testid=income-year]').setValue('2023');
  expect(wrapper.get('[data-testid=income-total]').text()).toContain('20,00');
  wrapper.unmount();
});

it('keeps the previous amount as context only in an expanded journal month', async () => {
  const hidden = amountsSwitch();
  const { wrapper } = await history(
    {
      snapshots: [],
      inflows: [inflow('f7777777-7777-4777-8777-777777777777', '2026-03-02', '400')],
    },
    () =>
      json([
        {
          month: '2026-03-01',
          usd: '234560',
          rub: '18764800',
          eur: '187648',
          usdRub: '80',
          eurUsd: '1.25',
        },
      ]),
  );
  expect(wrapper.get('[data-testid=income-total]').text()).toContain('400,00');
  const label = 'В таблице за этот месяц было';
  expect(wrapper.text()).not.toContain(label);
  await wrapper
    .findAll('button')
    .find((b) => b.text().includes('Март'))!
    .trigger('click');
  expect(wrapper.text().replace(/\s/g, '')).toMatch(/Втаблицезаэтотмесяцбыло.*234560,00/);
  await display('GBP');
  expect(wrapper.text()).toContain('Суммы из таблицы есть только в USD, EUR и RUB');
  await display('USD');
  expect(wrapper.text()).toContain(label);
  hidden.value = true;
  await flushPromises();
  expect(wrapper.text()).not.toContain(label);
  expect(leaks(document, ['234560', '18764800', '187648'])).toEqual([]);
  wrapper.unmount();
});

it('keeps covered dates and same-currency amounts after offline writes widen the period', async () => {
  amountsSwitch();
  const march = inflow('f1111111-1111-4111-8111-111111111111', '2026-03-08', '400', 'EUR');
  const june = inflow('f2222222-2222-4222-8222-222222222222', '2026-06-05', '35');
  const august = inflow('f4444444-4444-4444-8444-444444444444', '2026-08-01', '50', 'EUR');
  const dec = inflow('f3333333-3333-4333-8333-333333333333', '2026-12-15', '100', 'EUR');
  const { fetch } = closeApi(
    {
      snapshots: [],
      inflows: [march],
      history: [{ base: 'EUR', quote: 'USD', value: '1.25', date: '2026-03-08', source: 'api' }],
    },
    (path) =>
      path === '/legacy-income'
        ? json([
            {
              month: '2010-02-01',
              usd: '20',
              rub: '1600',
              eur: '16',
              usdRub: '80',
              eurUsd: '1.25',
            },
          ])
        : undefined,
  );
  const client = new QueryClient({ defaultOptions: defaultQueryOptions });
  const { wrapper } = await mountAt(
    IncomeHistoryPage,
    '/results/income',
    async (path, init) => {
      if (!onlineManager.isOnline()) throw new TypeError('Failed to fetch');
      return fetch(path, init);
    },
    { global: { provide: { [PRIVACY_KEY as symbol]: {} } } },
    true,
    client,
  );
  await flushPromises();
  const total = () => wrapper.get('[data-testid=income-total]').text();
  expect(total()).toContain('500,00');
  onlineManager.setOnline(false);
  client.setQueryData(inflowsKey({}), [june, march]);
  await flushPromises();
  expect(total()).toContain('535,00');
  client.setQueryData(ratesKey(august.receivedOn), [
    { base: 'EUR', quote: 'USD', date: '2026-07-29', value: '1.4', source: 'api' },
  ]);
  client.setQueryData(inflowsKey({}), [august, june, march]);
  await flushPromises();
  expect(total()).toContain('605,00');
  client.setQueryData(inflowsKey({}), [dec, august, june, march]);
  await flushPromises();
  expect(wrapper.find('[data-testid=income-total]').exists()).toBe(false);
  const text = wrapper.text().replace(/\s/g, '');
  expect(text).toMatch(
    /Март.*500,00.*Июнь.*35,00.*Август.*70,00.*Декабрь.*Неткурсанадатупоступления/,
  );
  await wrapper.get('[data-testid=income-year]').setValue('2010');
  expect(total()).toContain('20,00');
  wrapper.unmount();
});

it.each([
  [200, 0],
  [200, 90000],
  [503, 0],
] as const)(
  'waits for the missing source before HTTP %i with a cached list aged %i ms',
  async (status, age) => {
    amountsSwitch();
    const client = new QueryClient({
      defaultOptions: { queries: { staleTime: 60000, retry: false } },
    });
    client.setQueryData(INCOME_SOURCES_KEY, [], { updatedAt: Date.now() - age });
    let release!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const { fetch, calls } = closeApi(
      {
        snapshots: [],
        inflows: [inflow('f1111111-1111-4111-8111-111111111111', '2026-03-08', '400')],
      },
      (path) =>
        path === '/legacy-income' ? json([]) : path === '/income-sources' ? pending : undefined,
    );
    const { wrapper } = await mountAt(
      IncomeHistoryPage,
      '/results/income',
      fetch,
      { global: { provide: { [PRIVACY_KEY as symbol]: {} } } },
      true,
      client,
    );
    await flushPromises();
    expect(wrapper.text()).not.toContain('Не удалось загрузить доходы');
    expect(wrapper.find('[data-testid=income-loading]').exists()).toBe(true);
    expect(calls.filter((c) => c.path === '/income-sources')).toHaveLength(1);
    release(json([{ ...source, separate: true }], status));
    await flushPromises();
    expect(wrapper.text()).toContain(status === 200 ? 'Salary' : 'Не удалось загрузить доходы');
    wrapper.unmount();
  },
);

it('draws every bar from zero and stripes only the incomplete years', async () => {
  amountsSwitch();
  const sheet = (month: string, usd: string) => ({
    month,
    usd,
    rub: '100',
    eur: '1',
    usdRub: '80',
    eurUsd: '1.25',
  });
  const { wrapper } = await history({ snapshots: [] }, () =>
    json([
      ...Array.from({ length: 12 }, (_, i) =>
        sheet('2007-' + String(i + 1).padStart(2, '0') + '-01', '10'),
      ),
      sheet('2008-03-01', '30'),
      sheet('2009-04-01', '0'),
    ]),
  );
  const bars = wrapper.get('[role=slider]').findAll('[aria-hidden=true] > div:first-child > span');
  expect(bars).toHaveLength(3);
  const height = (i: number) => parseFloat((bars[i]!.element as HTMLElement).style.height);
  expect(height(0)).toBeGreaterThan(0);
  expect(height(1)).toBeCloseTo(height(0) / 4);
  expect(height(2)).toBe(0);
  expect(bars[0]!.classes().join(' ')).not.toContain('repeating-linear-gradient');
  expect(bars[1]!.classes().join(' ')).toContain('repeating-linear-gradient');
  wrapper.unmount();
});
