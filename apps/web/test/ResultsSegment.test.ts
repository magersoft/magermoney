/**
 * The Итоги segment of the Goals tab (spec §6, "Итоги"): the year so far, a
 * bar per month and the months themselves, mounted inside the shell so the
 * bar action is the one the app renders.
 *
 * The months: December 2025 from the sheet (the starting point), September
 * 2026 from the sheet, October closed in the app (the cut-over) and November
 * closed after it. In dollars that is +2000, +700 and +500 for 2026, the first
 * two with the rate moves inside.
 */
import { leaks } from '@magermoney/ui/test/leaks';
import { amountsSwitch } from './fixtures/hidden-amounts.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, type DOMWrapper } from '@vue/test-utils';
import { QueryClient, dehydrate, hydrate, onlineManager } from '@tanstack/vue-query';
import { defaultQueryOptions } from '../src/app/query.js';
import SavingsPage from '../src/modules/savings/ui/SavingsPage.vue';
import {
  resetDisplayCurrency,
  useDisplayCurrency,
} from '../src/modules/rates/application/use-display-currency.js';
import { json, mountAt } from './fixtures/income-mount.js';
import {
  ACC_USD,
  accountsNow,
  closeApi,
  inflow,
  novemberClosed,
  octoberClosed,
  source,
  septemberLegacy,
  type CloseData,
} from './fixtures/snapshots.js';

const decemberLegacy = {
  ...septemberLegacy,
  id: 'b0000000-0000-4000-8000-000000000000',
  month: '2025-12',
  takenOn: null,
  comment: 'Начало таблицы',
  totals: [
    { currency: 'USD', amount: '8000' },
    { currency: 'EUR', amount: '7200' },
    { currency: 'RUB', amount: '720000' },
  ],
};
/** November: the dollar account grew by 500, the euro one stayed, at October's rates. */
const november = {
  ...novemberClosed,
  balances: [{ accountId: ACC_USD, amount: '10000', currency: 'USD' }, octoberClosed.balances[1]!],
};
const year = {
  snapshots: [decemberLegacy, septemberLegacy, octoberClosed, november],
  inflows: [inflow('f5555555-5555-4555-8555-555555555555', '2026-11-20', '2000')],
} satisfies CloseData;

const RESULTS = '/goals?tab=results';
async function open(
  data: CloseData = year,
  routes?: Parameters<typeof closeApi>[1],
  at = RESULTS,
  client?: QueryClient,
) {
  const api = closeApi(data, routes);
  const mounted = await mountAt(SavingsPage, at, api.fetch, {}, true, client);
  await flushPromises();
  await flushPromises();
  return mounted;
}

/** happy-dom is 1024 px wide, where Итоги are a table. */
const width = (px: number) =>
  (
    window as unknown as { happyDOM: { setViewport(v: { width: number }): void } }
  ).happyDOM.setViewport({ width: px });

beforeEach(() => {
  width(390);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T09:00:00.000Z'));
  resetDisplayCurrency();
});
afterEach(() => {
  width(1024);
  onlineManager.setOnline(true);
  vi.useRealTimers();
  localStorage.clear();
});

const digits = (text: string) => text.replace(/[^\d.,+−-]/g, '');
const bars = (w: { findAll: (s: string) => DOMWrapper<Element>[] }) =>
  w.findAll('[data-testid="results-bar"]');

describe('ResultsSegment', () => {
  it('reports own and separate receipts by calendar year even before the first close, and masks both', async () => {
    const hidden = amountsSwitch();
    const other = {
      ...source,
      id: 'b4444444-4444-4444-8444-444444444444',
      isPrimary: false,
      separate: true,
      name: 'Studio',
    };
    const { wrapper } = await open({
      snapshots: [],
      sources: [source, other],
      inflows: [
        {
          ...inflow('f6666666-6666-4666-8666-666666666666', '2026-12-15', '380000', 'EUR'),
          incomeSourceId: other.id,
        },
        inflow('f7777777-7777-4777-8777-777777777777', '2026-01-01', '712300'),
        inflow('f8888888-8888-4888-8888-888888888888', '2025-12-31', '1200'),
      ],
    });
    const section = wrapper.get('[data-testid="year-income"]');
    const read = () => section.text().replace(/\s/g, '');
    expect(read()).toMatch(/2026.*712300.*Studio.*475000.*Вместе.*1187300/);
    hidden.value = true;
    await flushPromises();
    expect(leaks(document, ['712300', '475000', '1187300'])).toEqual([]);
    expect(read()).not.toMatch(/712300|475000|1187300/);
    hidden.value = false;
    await section.get('select').setValue('2025');
    await flushPromises();
    expect(read()).toContain('1200');
    expect(read()).not.toContain('712300');
    wrapper.unmount();
  });
  it('is the third tab of the Goals screen', async () => {
    const { wrapper } = await open();
    const strip = wrapper.get('[data-testid="savings-tabs"]');
    expect(strip.findAll('[role="tab"]').map((t) => t.text())).toEqual(['Цели', 'Активы', 'Итоги']);
    expect(wrapper.find('[data-testid="savings-segment-results"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('opens at the money by the years when that is what the link is about, once', async () => {
    const into = vi.fn();
    const was = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element, how) {
      if (this.id === 'years') into(how);
    };
    try {
      const plain = await open();
      expect(into).not.toHaveBeenCalled();
      plain.wrapper.unmount();

      const { wrapper, router } = await open(year, undefined, `${RESULTS}#years`);
      expect(into).toHaveBeenCalledExactlyOnceWith({ block: 'start' });
      expect(document.activeElement?.id).toBe('capital-history-title');
      /* The address is the segment's again: gone back to, it opens where it was left. */
      expect(router.currentRoute.value.fullPath).toBe(RESULTS);
      wrapper.unmount();
    } finally {
      Element.prototype.scrollIntoView = was;
    }
  });

  it('sums the year so far and its monthly average, and nothing of what there is beside them', async () => {
    const { wrapper } = await open();
    /* November has its Saved apart from the rates; the two that have not are marked, not the whole year. */
    expect(wrapper.get('[data-testid="results-year"]').text()).toBe('Отложено за 2026');
    /* How much there is has a block of its own, and there a change is a change. */
    const there = wrapper.get('[data-testid="capital-history"]').text();
    expect(wrapper.text().replace(there, '')).not.toContain('Изменение');
    expect(digits(wrapper.get('[data-testid="results-so-far"]').text())).toContain('+3200,00');
    expect(digits(wrapper.get('[data-testid="results-average"]').text())).toContain('+1066,67');
    wrapper.unmount();
  });

  it('keeps what there will be on the accounts apart, by its own name, as an estimate', async () => {
    const { wrapper } = await open();
    const end = wrapper.get('[data-testid="results-end"]');
    expect(end.get('h2').text()).toBe('На счетах в конце 2026, по оценке');
    // November's 11 200 and one more average month.
    expect(digits(end.get('[data-testid="results-end-amount"]').text())).toContain('12266,67');
    expect(end.get('[data-testid="results-end-amount"]').text()).toContain('≈');
    expect(end.get('[data-testid="results-end-hint"]').text()).toContain(
      'Это все деньги на счетах, а не отложенное за год',
    );
    /* Neither the sum of the savings nor its heading is in there, and the other way round. */
    const summary = wrapper.get('[aria-labelledby="results-summary-title"]');
    expect(summary.element.contains(end.element)).toBe(false);
    expect(summary.text()).not.toContain('На счетах');
    wrapper.unmount();
  });

  it('says why there is no estimate rather than showing a figure', async () => {
    const { wrapper } = await open({ ...year, snapshots: [septemberLegacy] });
    const end = wrapper.get('[data-testid="results-end"]');
    expect(end.get('[data-testid="results-end-none"]').text()).toContain('Оценки пока нет');
    expect(end.find('[data-amount]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('draws twelve slots and hatches the months whose figure has the rate moves inside', async () => {
    const { wrapper } = await open();
    const all = bars(wrapper);
    expect(all).toHaveLength(12);
    const [september, october, november2, december] = all.slice(8);
    for (const hatched of [september!, october!]) {
      expect(hatched.attributes('data-hatched')).toBe('true');
      expect(hatched.text()).toContain('вместе с курсами');
    }
    expect(november2!.attributes('data-hatched')).toBe('false');
    expect(november2!.text()).not.toContain('вместе с курсами');
    expect(november2!.text()).toContain('Ноябрь');
    expect(digits(november2!.text())).toContain('+500,00');
    expect(december!.text()).toContain('не закрыт');
    expect(wrapper.get('[data-testid="results-with-rates"]').text()).toBe(
      '2 месяца посчитаны вместе с курсами, как в вашей старой таблице',
    );
    wrapper.unmount();
  });

  it('calls a year a change only where no month of it has a Saved apart from the rates', async () => {
    width(1440);
    const { wrapper } = await open({ ...year, snapshots: [decemberLegacy, septemberLegacy] });
    expect(wrapper.get('[data-testid="results-year"]').text()).toBe('Изменение за 2026');
    expect(wrapper.findAll('[data-testid="results-table"] thead th')[1]!.text()).toBe(
      'Изменение с учётом курсов',
    );
    wrapper.unmount();
  });

  it('has no footnote while no month of the year has the rate moves inside', async () => {
    const { wrapper } = await open({ ...year, snapshots: [octoberClosed, november] });
    expect(bars(wrapper)).toHaveLength(12);
    expect(bars(wrapper).filter((b) => b.attributes('data-hatched') === 'true')).toHaveLength(0);
    expect(wrapper.find('[data-testid="results-with-rates"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('lists the months of the year, newest first, with the sheet’s mark, and another year at a tap', async () => {
    const { wrapper, router } = await open();
    const choices = () => wrapper.findAll('[data-testid="results-year-choice"]');
    expect(choices().map((c) => c.get('span').text())).toEqual(['2026', '2025']);
    expect(choices().map((c) => c.attributes('aria-pressed'))).toEqual(['true', 'false']);
    expect(digits(choices()[0]!.get('[data-testid="results-year-total"]').text())).toContain(
      '+3200,00',
    );
    expect(choices()[1]!.text()).toContain('точка отсчёта');

    const rows = () => wrapper.findAll('[data-testid="results-month"]');
    expect(rows().map((r) => r.get('[data-testid="results-month-name"]').text())).toEqual([
      'Ноябрь',
      'Октябрь',
      'Сентябрь',
    ]);
    expect(rows()[1]!.text()).toContain('Отпуск');
    expect(rows()[2]!.find('[data-testid="results-month-sheet"]').text()).toBe('из таблицы');
    expect(rows()[0]!.find('[data-testid="results-month-sheet"]').exists()).toBe(false);

    await choices()[1]!.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query).toEqual({ tab: 'results', month: '2025-12' });
    // The sheet's first month is where counting starts: there is nothing to compare it with.
    expect(rows()).toHaveLength(1);
    expect(rows()[0]!.text()).toContain('точка отсчёта');
    expect(rows()[0]!.find('[data-testid="results-month-sheet"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="results-end"] h2').text()).toBe('На счетах в конце 2025');
    wrapper.unmount();
  });

  it('has no years to choose from while there is one', async () => {
    const { wrapper } = await open({ ...year, snapshots: [septemberLegacy, octoberClosed] });
    expect(wrapper.find('[data-testid="results-year-choice"]').exists()).toBe(false);
    wrapper.unmount();
  });

  describe('a month on the chart', () => {
    const radio = (w: Awaited<ReturnType<typeof open>>['wrapper'], i: number) =>
      w.findAll<HTMLInputElement>('[data-testid="results-bar"] input')[i]!;
    const read = (w: Awaited<ReturnType<typeof open>>['wrapper'], id: string) =>
      w.get(`[data-testid="results-${id}"]`);

    it('is the latest one at first, and is opened in two presses', async () => {
      const { wrapper, router } = await open();
      expect(read(wrapper, 'reading-month').text()).toBe('Ноябрь');
      expect(radio(wrapper, 10).element.checked).toBe(true);
      expect(read(wrapper, 'reading-what').text()).toBe('отложено');

      await radio(wrapper, 8).trigger('change');
      await flushPromises();
      expect(router.currentRoute.value.query).toEqual({ tab: 'results', month: '2026-09' });
      expect(radio(wrapper, 8).element.checked).toBe(true);
      expect(read(wrapper, 'reading-month').text()).toBe('Сентябрь');
      expect(digits(read(wrapper, 'reading-amount').text())).toContain('+2000,00');
      expect(read(wrapper, 'reading-sheet').text()).toBe('из таблицы');
      expect(read(wrapper, 'reading-what').text()).toBe('с курсами');
      expect(read(wrapper, 'open-month').text()).toBe('Открыть сентябрь');

      await read(wrapper, 'open-month').trigger('click');
      await flushPromises();
      expect(router.currentRoute.value.fullPath).toBe('/results/2026-09');
      wrapper.unmount();
    });

    it('is the one the address names, and the latest one when it names none there is', async () => {
      for (const [month, name] of [
        ['2026-10', 'Октябрь'],
        ['2026-02', 'Ноябрь'],
        ['nonsense', 'Ноябрь'],
      ]) {
        const { wrapper } = await open(year, undefined, `${RESULTS}&month=${month}`);
        expect(read(wrapper, 'reading-month').text()).toBe(name);
        wrapper.unmount();
      }
    });

    it('can be chosen only if it is on record, and each says itself whole', async () => {
      const { wrapper } = await open();
      const all = wrapper.findAll<HTMLInputElement>('[data-testid="results-bar"] input');
      expect(all.map((r) => r.element.disabled).lastIndexOf(false)).toBe(10);
      expect(all.filter((r) => !r.element.disabled)).toHaveLength(3);
      expect(new Set(all.map((r) => r.attributes('name'))).size).toBe(1);
      const names = all.map((r) => r.element.closest('label')!.textContent!.replace(/\s+/g, ' '));
      expect(names[8]).toMatch(/Сентябрь: .*2.000,00.*, вместе с курсами/);
      expect(names[11]).toContain('Декабрь: не закрыт');
      wrapper.unmount();
    });

    it('is reached by the buttons too, into the year before', async () => {
      const { wrapper } = await open();
      const prev = () => wrapper.get('[data-testid="month-prev"]').trigger('click');
      await prev();
      await flushPromises();
      expect(read(wrapper, 'reading-month').text()).toBe('Октябрь');
      expect(wrapper.get('[data-testid="month-steps-said"]').text()).toMatch(
        /^Октябрь 2026: .*700,00/,
      );
      await prev();
      await flushPromises();
      await prev();
      await flushPromises();
      expect(read(wrapper, 'reading-month').text()).toBe('Декабрь');
      expect(read(wrapper, 'year').text()).toContain('2025');
      expect(wrapper.get('[data-testid="month-prev"]').attributes('aria-disabled')).toBe('true');
      wrapper.unmount();
    });
  });

  it('shows the best month without a figure being read: a bar from one zero, and a word', async () => {
    const { wrapper } = await open();
    const rows = wrapper.findAll('[data-testid="results-month"]');
    const long = (i: number) =>
      parseFloat(
        rows[i]!.get<HTMLElement>('[data-slot="saved-bar"] [data-below]').element.style.width,
      );
    /* +500, +700 and +2000 on one scale. */
    expect(long(2) / long(0)).toBeCloseTo(4);
    expect(long(1) / long(0)).toBeCloseTo(1.4);
    expect(rows.map((r) => r.find('[data-testid="results-month-best"]').exists())).toEqual([
      false,
      false,
      true,
    ]);
    expect(wrapper.get('[data-testid="results-list-scale"]').text()).toMatch(
      /^Полосы: от 0 до \+.?\$.2.000$/,
    );
    wrapper.unmount();
  });

  it('draws less than zero to the left of it, and nothing for a zero', async () => {
    const closed = (month: string, usd: string) => ({
      ...november,
      id: `b0000000-0000-4000-8000-0000000000${month.slice(5)}`,
      month,
      takenOn: `${month}-28`,
      balances: [{ accountId: ACC_USD, amount: usd, currency: 'USD' }],
    });
    const { wrapper } = await open({
      ...year,
      snapshots: [closed('2026-08', '900'), closed('2026-09', '900'), closed('2026-10', '400')],
    });
    const [october, september, august] = wrapper.findAll('[data-testid="results-month"]');
    expect(october!.get('[data-below]').attributes('data-below')).toBe('true');
    expect(september!.find('[data-slot="saved-bar"]').exists()).toBe(true);
    expect(september!.find('[data-below]').exists()).toBe(false);
    /* The first one has no figure, which is not a zero. */
    expect(august!.find('[data-slot="saved-bar"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="results-month-best"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('compares the months in a table on a wide window, what came in and went out included', async () => {
    width(1440);
    const { wrapper } = await open();
    const table = wrapper.get('[data-testid="results-table"]');
    expect(table.findAll('thead th').map((h) => h.text())).toEqual([
      'Месяц',
      'Отложено',
      'Изменение курсов',
      'Поступило',
      'Ушло',
      'На счетах',
    ]);
    const [first, , sheet] = table.findAll('[data-testid="results-table-row"]');
    const cell = (row: typeof first, id: string) =>
      row!.get(`[data-testid="results-table-${id}"]`).text();
    expect(first!.get('th[scope="row"]').text()).toContain('Ноябрь');
    expect(digits(cell(first, 'saved'))).toContain('+500,00');
    expect(digits(cell(first, 'inflows'))).toContain('2000,00');
    expect(digits(cell(first, 'outflows'))).toContain('1500,00');
    expect(digits(cell(first, 'capital'))).toContain('11200,00');
    expect(cell(sheet, 'inflows')).toContain('нет данных');
    await first!.get('a').trigger('click');
    await flushPromises();
    wrapper.unmount();
  });

  it('says in words that more was added than recorded, instead of a spending below zero', async () => {
    width(1440);
    const { wrapper } = await open({ ...year, inflows: [] });
    const cell = wrapper.get('[data-testid="results-table-outflows"]');
    expect(cell.text().replace(/\s+/g, ' ')).toMatch(
      /^прибавилось на .*500,00.* больше, чем записано$/,
    );
    expect(cell.text()).not.toMatch(/[−-]/);
    wrapper.unmount();
  });

  /** Итоги on a wide window, opened again with the months newer than the receipts. */
  const uneven = async (
    px: number,
    routes: Parameters<typeof closeApi>[1],
    receipts = '2026-12-15T06:10:00.000Z',
  ) => {
    width(px);
    const first = new QueryClient({ defaultOptions: defaultQueryOptions });
    (await open(year, undefined, RESULTS, first)).wrapper.unmount();
    const kept = JSON.parse(JSON.stringify(dehydrate(first))) as ReturnType<typeof dehydrate>;
    for (const q of kept.queries)
      q.state.dataUpdatedAt = Date.parse(
        q.queryKey[0] === 'inflows' ? receipts : '2026-12-15T06:40:00.000Z',
      );
    vi.setSystemTime(new Date('2026-12-17T09:00:00.000Z'));
    const again = new QueryClient({
      defaultOptions: {
        ...defaultQueryOptions,
        queries: { ...defaultQueryOptions.queries, retry: false },
      },
    });
    hydrate(again, kept);
    const { wrapper } = await open(year, routes, RESULTS, again);
    await flushPromises();
    return wrapper;
  };

  it('dates the table by the older of its two answers when neither is refreshed', async () => {
    const refused = () => json({ code: 'internal', message: 'boom' }, 500);
    const table = await uneven(1440, refused);
    expect(digits(table.get('[data-testid="results-table-inflows"]').text())).toContain('2000,00');
    expect(table.get('[data-testid="results-stored"]').text()).toMatch(/, \d\d:10\./);
    table.unmount();
    /* The months are the older ones here, and they are the ones to name. */
    const older = await uneven(1440, refused, '2026-12-15T06:55:00.000Z');
    expect(older.get('[data-testid="results-stored"]').text()).toMatch(/, \d\d:40\./);
    older.unmount();
    /* The list has no receipts in it, so their age is nobody's business. */
    const list = await uneven(390, refused);
    expect(list.get('[data-testid="results-stored"]').text()).toMatch(/, \d\d:40\./);
    list.unmount();
  });

  it('dates the table by the receipts when they alone could not be refreshed', async () => {
    const wrapper = await uneven(1440, (path) =>
      path.startsWith('/inflows') ? json({ code: 'internal', message: 'boom' }, 500) : undefined,
    );
    expect(wrapper.get('[data-testid="results-stored"]').text()).toMatch(
      /^Обновить не получилось\. Показываем данные от 15 декабря, \d\d:10\./,
    );
    wrapper.unmount();
  });

  it('keeps the table when the receipts do not come, and says what is missing', async () => {
    width(1440);
    const { wrapper } = await open(year, (path) =>
      path.startsWith('/inflows') ? json({ code: 'internal', message: 'boom' }, 500) : undefined,
    );
    expect(wrapper.findAll('[data-testid="results-table-row"]')).toHaveLength(3);
    expect(wrapper.get('[data-testid="results-table-waiting"]').text()).toContain('Не получилось');
    wrapper.unmount();
  });

  it('does not claim the inflows are absent when only the rate history is missing', async () => {
    width(1440);
    const client = new QueryClient({
      defaultOptions: { queries: { ...defaultQueryOptions.queries, retry: false } },
    });
    const before = await open(year, undefined, RESULTS, client);
    expect(before.wrapper.find('[data-testid="results-table-waiting"]').exists()).toBe(false);
    before.wrapper.unmount();
    const history = ['rates', 'history'];
    expect(client.getQueriesData({ queryKey: history })).toHaveLength(1);
    client.removeQueries({ queryKey: history });
    expect(client.getQueriesData({ queryKey: ['inflows'] })).toHaveLength(1);
    onlineManager.setOnline(false);
    const { wrapper } = await open(
      year,
      () => {
        throw new TypeError('Failed to fetch');
      },
      RESULTS,
      client,
    );
    expect(wrapper.get('[data-testid="results-table-waiting"]').text()).toContain(
      'На устройстве не хватает данных о поступлениях или курсах',
    );
    wrapper.unmount();
  });

  /* From when it is and that there is no network is said once, above every screen (`ConnectionMark`). */
  it('opens offline on another day with what the device kept, and leaves its age to the shell', async () => {
    const online = new QueryClient({ defaultOptions: defaultQueryOptions });
    const before = await open(year, undefined, RESULTS, online);
    expect(before.wrapper.find('[data-testid="results-stored"]').exists()).toBe(false);
    before.wrapper.unmount();
    const kept = JSON.parse(JSON.stringify(dehydrate(online)));

    vi.setSystemTime(new Date('2026-12-17T09:00:00.000Z'));
    onlineManager.setOnline(false);
    const offline = new QueryClient({ defaultOptions: defaultQueryOptions });
    hydrate(offline, kept);
    const { wrapper } = await open(
      year,
      () => {
        throw new TypeError('Failed to fetch');
      },
      RESULTS,
      offline,
    );
    expect(digits(wrapper.get('[data-testid="results-so-far"]').text())).toContain('+3200,00');
    expect(wrapper.find('[data-testid="results-stored"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says the refresh failed when there is a connection and an older answer', async () => {
    let fail = false;
    const { wrapper } = await open(
      year,
      (path) =>
        fail && path === '/snapshots'
          ? json({ code: 'internal', message: 'boom' }, 500)
          : undefined,
      RESULTS,
      new QueryClient({ defaultOptions: { queries: { retry: false } } }),
    );
    expect(wrapper.find('[data-testid="results-stored"]').exists()).toBe(false);
    fail = true;
    const client = (
      wrapper.vm.$ as unknown as { appContext: { provides: Record<string, QueryClient> } }
    ).appContext.provides.VUE_QUERY_CLIENT!;
    await client.refetchQueries({ queryKey: ['snapshots'] });
    await flushPromises();
    const note = wrapper.get('[data-testid="results-stored"]');
    expect(note.text()).toContain('Обновить не получилось');
    fail = false;
    await note.get('button').trigger('click');
    await flushPromises();
    await flushPromises();
    expect(wrapper.find('[data-testid="results-stored"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('opens a month from its row', async () => {
    const { wrapper, router } = await open();
    await wrapper.get('[data-testid="results-month"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/results/2026-11');
    wrapper.unmount();
  });

  it('says which months it cannot show in a currency the sheet never held, and leaves them out of the sum', async () => {
    // `beforeEach` dropped the switch and what it remembered; this is the remembered choice.
    localStorage.setItem('displayCurrency', 'GBP');
    const withPound = (s: typeof octoberClosed) => ({
      ...s,
      rates: [...s.rates, { base: 'GBP', valueInUsd: '1.25' }],
    });
    const { wrapper } = await open({
      ...year,
      snapshots: [decemberLegacy, septemberLegacy, withPound(octoberClosed), withPound(november)],
    });
    expect(useDisplayCurrency().current.value).toBe('GBP');

    const rows = wrapper.findAll('[data-testid="results-month"]');
    const september = rows.find((r) => r.text().includes('Сентябрь'))!;
    expect(september.text()).toContain('не пересчитать');
    // November alone converts: 500 dollars at 1.25.
    expect(digits(wrapper.get('[data-testid="results-so-far"]').text())).toContain('+400,00');
    expect(wrapper.get('[data-testid="results-not-convertible"]').text()).toBe(
      'В GBP не пересчитать 2 месяца, в сумме их нет',
    );
    expect(wrapper.get('[data-testid="results-year-partial"]').text()).toBe('без 2 мес.');
    wrapper.unmount();
  });

  it('names the accounts its sum leaves out for want of a frozen rate', async () => {
    const ACC_GBP = 'a4444444-4444-4444-8444-444444444444';
    const { wrapper } = await open({
      ...year,
      snapshots: [
        decemberLegacy,
        septemberLegacy,
        octoberClosed,
        {
          ...november,
          balances: [...november.balances, { accountId: ACC_GBP, amount: '500', currency: 'GBP' }],
        },
      ],
      accounts: [
        ...accountsNow,
        { ...accountsNow[0], id: ACC_GBP, name: 'Pound pot', currency: 'GBP' },
      ],
    });
    expect(wrapper.get('[data-testid="results-unpriced"]').text()).toBe(
      'Нет курса, поэтому не вошли в сумму: Pound pot',
    );
    // The month and its year say so in the list too, where an older year has no summary card.
    const [novemberRow, octoberRow] = wrapper.findAll('[data-testid="results-month"]');
    expect(novemberRow!.get('[data-testid="results-month-unpriced"]').text()).toBe(
      'не все счета: нет курса',
    );
    expect(octoberRow!.find('[data-testid="results-month-unpriced"]').exists()).toBe(false);
    const [y2026, y2025] = wrapper.findAll('[data-testid="results-year-choice"]');
    expect(y2026!.get('[data-testid="results-year-unpriced"]').text()).toBe('не все счета');
    expect(y2025!.find('[data-testid="results-year-unpriced"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('is named Итоги in the bar and in its heading, whether a month can be closed or not', async () => {
    for (const snapshots of [year.snapshots, year.snapshots.slice(0, 3), []]) {
      const { wrapper } = await open({ ...year, snapshots });
      expect(wrapper.get('[data-testid="page-title"]').text()).toBe('Итоги');
      expect(wrapper.get('h1').text()).toBe('Итоги');
      wrapper.unmount();
    }
  });

  it('offers to close a month on the screen, by its whole name, only while one can be closed', async () => {
    const closed = await open();
    expect(closed.wrapper.find('[data-testid="results-close"]').exists()).toBe(false);
    expect(closed.wrapper.find('[data-testid="results-close-why"]').exists()).toBe(false);
    /* Who looks for the button is told when it comes, in its place. */
    const opens = closed.wrapper.get('main [data-testid="results-close-opens"]');
    expect(opens.text().replace(/\s/g, ' ')).toBe('Декабрь можно закрыть с 1 января.');
    expect(
      opens.element.compareDocumentPosition(
        closed.wrapper.get('[data-testid="results-reading"]').element,
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    closed.wrapper.unmount();

    const { wrapper, router } = await open({
      ...year,
      snapshots: [decemberLegacy, septemberLegacy, octoberClosed],
    });
    expect(wrapper.find('[data-testid="results-close-opens"]').exists()).toBe(false);
    const action = wrapper.get('main [data-testid="results-close"]');
    expect(action.text()).toBe('Закрыть ноябрь');
    expect(wrapper.get('[data-testid="results-close-why"]').text()).toBe(
      'Ноябрь закончился, но в итоги ещё не вошёл.',
    );
    /* Before the picture, which is what pushed it off the first screen of a phone. */
    const picture = wrapper.get('[data-testid="results-reading"]').element;
    expect(
      action.element.compareDocumentPosition(picture) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await action.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/close');
    wrapper.unmount();
  });

  it.each([[], [septemberLegacy]].map((snapshots) => ({ snapshots })))(
    'offers an account instead of closing with no active accounts ($snapshots.length months)',
    async ({ snapshots }) => {
      const { wrapper } = await open({ snapshots, accounts: [] });
      expect(wrapper.find('[data-testid="results-close"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="results-close-opens"]').exists()).toBe(false);
      expect(wrapper.get('main a[href="/accounts/new"]').text()).toBe('Добавить первый счёт');
      wrapper.unmount();
    },
  );

  it('offers another account when only archived ones remain', async () => {
    const { wrapper } = await open({
      snapshots: [],
      accounts: accountsNow.filter((a) => a.archivedAt),
    });
    expect(wrapper.find('main a[href="/close"]').exists()).toBe(false);
    expect(wrapper.get('main a[href="/accounts/new"]').text()).toBe('Добавить счёт');
    wrapper.unmount();
  });

  it.each([false, true])('retries just the missing accounts (history %s)', async (history) => {
    let failed = true;
    const { wrapper } = await open({ snapshots: history ? [septemberLegacy] : [] }, (path) =>
      path === '/accounts' && failed ? json({ code: 'INTERNAL', message: 'boom' }, 500) : undefined,
    );
    const error = wrapper.get('[data-testid="results-accounts-error"]');
    expect(error.text()).toContain('Не удалось загрузить счета');
    expect(error.get('button').text()).toContain('Повторить');
    expect(wrapper.find('main a[href="/accounts/new"]').exists()).toBe(false);
    if (history) expect(wrapper.text()).toContain('сентябр');
    failed = false;
    await error.get('button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="results-accounts-error"]').exists()).toBe(false);
    expect(wrapper.find('main a[href="/close"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('does not guess at the action before the accounts arrive', async () => {
    const { wrapper } = await open({ snapshots: [] }, (p) =>
      p === '/accounts' ? new Promise<Response>(() => {}) : undefined,
    );
    expect(wrapper.get('[data-testid="results-empty"]').find('a').exists()).toBe(false);
    wrapper.unmount();
  });

  it('invites the first close while there are no months', async () => {
    const { wrapper } = await open({ snapshots: [] });
    const empty = wrapper.get('[data-testid="results-empty"]');
    expect(empty.text()).toContain('Закрытых месяцев пока нет');
    expect(empty.get('a').text()).toBe('Закрыть ноябрь');
    expect(wrapper.find('[data-testid="results-so-far"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows the error with a retry when the months fail to load', async () => {
    const { wrapper } = await open(year, (path) =>
      path === '/snapshots' ? json({ code: 'internal', message: 'boom' }, 500) : undefined,
    );
    expect(wrapper.find('[data-testid="results-error"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="results-empty"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
