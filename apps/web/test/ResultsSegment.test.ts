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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, type DOMWrapper } from '@vue/test-utils';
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

async function open(data: CloseData = year, routes?: Parameters<typeof closeApi>[1]) {
  const api = closeApi(data, routes);
  const mounted = await mountAt(SavingsPage, '/goals?tab=results', api.fetch, {}, true);
  await flushPromises();
  await flushPromises();
  return mounted;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T09:00:00.000Z'));
  resetDisplayCurrency();
});
afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

const digits = (text: string) => text.replace(/[^\d.,+−-]/g, '');
const bars = (w: { findAll: (s: string) => DOMWrapper<Element>[] }) =>
  w.findAll('[data-testid="results-bar"]');

describe('ResultsSegment', () => {
  it('is the third tab of the Goals screen', async () => {
    const { wrapper } = await open();
    const strip = wrapper.get('[data-testid="savings-tabs"]');
    expect(strip.findAll('[role="tab"]').map((t) => t.text())).toEqual(['Цели', 'Активы', 'Итоги']);
    expect(wrapper.find('[data-testid="savings-segment-results"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('sums the year so far, its monthly average and a forecast worded as an estimate', async () => {
    const { wrapper } = await open();
    /* October has the rate moves inside, so the year is a change and nothing here says «Отложено». */
    expect(wrapper.get('[data-testid="results-year"]').text()).toBe('Изменение за 2026');
    expect(wrapper.text()).not.toContain('Отложено');
    expect(digits(wrapper.get('[data-testid="results-so-far"]').text())).toContain('+3200,00');
    expect(digits(wrapper.get('[data-testid="results-average"]').text())).toContain('+1066,67');
    // November's 11 200 and one more average month: an estimate, and it says so.
    const forecast = wrapper.get('[data-testid="results-forecast"]');
    expect(digits(forecast.text())).toContain('12266,67');
    expect(forecast.text()).toContain('≈');
    expect(wrapper.get('[data-testid="results-forecast-label"]').text()).toContain('по оценке');
    expect(wrapper.get('[data-testid="results-forecast-hint"]').text()).toContain(
      'Если так пойдёт и дальше',
    );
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
      '2 месяца посчитаны вместе с курсами, как в таблице',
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

  it('lists the months newest first, by year, with each year’s total and the sheet’s mark', async () => {
    const { wrapper } = await open();
    const groups = wrapper.findAll('[data-testid="results-year-group"]');
    expect(groups.map((g) => g.get('h3').text())).toEqual(['2026', '2025']);
    expect(digits(groups[0]!.get('[data-testid="results-year-total"]').text())).toContain(
      '+3200,00',
    );

    const rows = groups[0]!.findAll('[data-testid="results-month"]');
    expect(rows.map((r) => r.get('[data-testid="results-month-name"]').text())).toEqual([
      'Ноябрь',
      'Октябрь',
      'Сентябрь',
    ]);
    expect(rows[0]!.text()).toContain('Ноябрь');
    expect(rows[1]!.text()).toContain('Отпуск');
    expect(rows[2]!.find('[data-testid="results-month-sheet"]').text()).toBe('из таблицы');
    expect(rows[0]!.find('[data-testid="results-month-sheet"]').exists()).toBe(false);

    // The sheet's first month is where counting starts: there is nothing to compare it with.
    const first = groups[1]!.get('[data-testid="results-month"]');
    expect(first.text()).toContain('точка отсчёта');
    expect(first.find('[data-testid="results-month-sheet"]').exists()).toBe(true);
    expect(groups[1]!.find('[data-testid="results-year-total"]').exists()).toBe(false);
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
    const [y2026, y2025] = wrapper.findAll('[data-testid="results-year-group"]');
    expect(y2026!.get('[data-testid="results-year-unpriced"]').text()).toBe('не все счета');
    expect(y2025!.find('[data-testid="results-year-unpriced"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('offers to close a month in the bar only while one can be closed', async () => {
    const closed = await open();
    expect(closed.wrapper.find('[data-testid="results-close"]').exists()).toBe(false);
    expect(closed.wrapper.get('[data-testid="page-title"]').text()).toBe('Цели');
    closed.wrapper.unmount();

    const { wrapper, router } = await open({
      ...year,
      snapshots: [decemberLegacy, septemberLegacy, octoberClosed],
    });
    const action = wrapper.get('[data-testid="results-close"]');
    expect(action.text()).toBe('Закрыть ноябрь');
    /*
     * «Закрыть сентябрь» is wider than the corner a centred title leaves free
     * on a 320 px phone, and a bare «Закрыть» reads as closing the screen. The
     * tab strip and the bottom bar already say where this is, so the title
     * gives the bar's width to the action.
     */
    expect(wrapper.find('[data-testid="page-title"]').exists()).toBe(false);
    await action.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/close');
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
