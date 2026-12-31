import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { flushPromises, type VueWrapper } from '@vue/test-utils';
import PlanPage from '../src/modules/plan/ui/PlanPage.vue';
import {
  resetDisplayCurrency,
  useDisplayCurrency,
} from '../src/modules/rates/application/use-display-currency.js';
import { amountsSwitch, stillClock } from './fixtures/hidden-amounts.js';
import { sourceDto } from './fixtures/income.js';
import { apiOf, cur, json, mountAt } from './fixtures/income-mount.js';

/**
 * TASK-230: the table behind the large sum of «Доходы». It is for reference
 * only, so what these tests watch as closely as its figures is that nothing
 * else on the Plan moves with it.
 */
const id = (n: number) => `${String(n).repeat(8)}-0000-4000-8000-000000000000`;
const source = (n: number, over: object) => ({
  ...sourceDto,
  id: id(n),
  isPrimary: false,
  ...over,
});
const untaxed = { taxRate: '0', commissionRate: '0' };
const beside = { name: 'Beside', separate: true };
const rent = {
  id: id(9),
  categoryId: id(8),
  name: 'Rent',
  amount: '200',
  currency: 'EUR',
  period: 'monthly',
  billingDay: 5,
  billingMonth: null,
  isEssential: true,
  activeFrom: '2020-01-01',
  activeTo: null,
};

let w: VueWrapper | undefined;
async function open(
  sources: unknown[],
  locale: 'ru' | 'en' = 'ru',
  rates?: Record<string, string>,
) {
  const api = apiOf((path) => {
    if (rates && path.startsWith('/rates'))
      return json(
        Object.entries(rates).map(([base, value]) => ({
          base,
          quote: 'USD',
          value,
          date: '2026-09-17',
          source: 'api',
        })),
      );
    if (path === '/income-sources') return json(sources);
    if (path === '/expenses') return json([rent]);
    if (path === '/expense-categories')
      return json([{ id: id(8), name: 'Home', icon: null, sortOrder: 0 }]);
    if (path === '/me/currencies') return json(['USD', 'EUR', 'RUB', 'GEL'].map(cur));
    return undefined;
  });
  const opened = await mountAt(PlanPage, '/plan', api, {}, true, undefined, locale);
  w = opened.wrapper;
  await flushPromises();
  return opened.router;
}
function close() {
  w?.unmount();
  w = undefined;
  document.body.innerHTML = '';
}
beforeEach(() => {
  resetDisplayCurrency();
  amountsSwitch(false);
});
afterEach(close);

const find = (name: string) => document.querySelector<HTMLElement>(`[data-testid="${name}"]`);
const get = (name: string) => {
  const found = find(name);
  if (!found) throw new Error(`No ${name}`);
  return found;
};
const words = (el: Element) => el.textContent.replace(/\s+/g, ' ').trim();
/** The figure as it is drawn, without the copy a screen reader gets. */
const drawn = (el: Element) =>
  [...el.querySelectorAll('[data-amount] > [aria-hidden]')]
    .map((amount) => amount.textContent.replace(/\s/g, ''))
    .join(' ');
const toggle = () => get('income-table-toggle');
async function press(el: HTMLElement) {
  el.click();
  await flushPromises();
}
const who = (value: 'own' | 'together') =>
  get('income-table').querySelector<HTMLElement>(`[data-value="${value}"]`);
const rows = () =>
  [...get('income-table').querySelectorAll('tbody tr')].map((row) =>
    [...row.querySelectorAll('td')].map(drawn),
  );
/** Everything on the screen but the table and what the button says of itself. */
function around() {
  const copy = document.body.cloneNode(true) as HTMLElement;
  copy.querySelector('[data-testid="income-table"]')?.remove();
  const button = copy.querySelector('[data-testid="income-table-toggle"]')!;
  button.removeAttribute('aria-expanded');
  button.removeAttribute('aria-controls');
  button.querySelector('svg')!.removeAttribute('class');
  return copy.innerHTML.replace(/<!--[\s\S]*?-->/g, '');
}

describe('the table of the income', () => {
  it('opens by the large sum and closes by it, and is not there until then', async () => {
    await open([sourceDto]);
    expect(find('income-table')).toBeNull();
    expect(toggle().tagName).toBe('BUTTON');
    expect(toggle().contains(get('income-net'))).toBe(true);
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(words(toggle())).toContain('Год, день, час и до налогов');

    await press(toggle());
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById(toggle().getAttribute('aria-controls')!)).toBe(
      get('income-table'),
    );
    const headers = (selector: string) =>
      [...get('income-table').querySelectorAll(selector)].map(words);
    expect(headers('thead th')).toEqual(['Период', 'На руки', 'До налогов']);
    expect(headers('tbody th')).toEqual(['Год', 'Месяц в плане', 'Рабочий день', 'Час']);

    await press(toggle());
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(find('income-table')).toBeNull();
  });

  it('shows the year, the month, the day and the hour, and its month is the large sum', async () => {
    await open([sourceDto]);
    await press(toggle());
    // 1000 USD, 765 of them net, at 1.16 to the euro
    expect(rows()).toEqual([
      ['+€7913,79', '€10344,83'],
      ['+€659,48', '€862,07'],
      ['+€30,44', '€39,79'],
      ['+€3,80', '€4,97'],
    ]);
    expect(drawn(get('income-net'))).toBe('+€659,48');
    expect(words(get('income-table'))).toContain('260 рабочих дней');
    expect(words(get('income-table'))).toContain('2080 часов');
  });

  it.each([
    ['1.136', ['50.69', '90.43', '1090.73'], '+€1084,38'],
    ['1.136', ['1090.73', '90.43', '50.69'], '+€1084,38'],
    ['1.152', ['0.02', '9.08', '11.78'], '+€18,13'],
    ['1.152', ['11.78', '9.08', '0.02'], '+€18,13'],
  ])('has the large sum for its month on half a cent too: %s, %j', async (EUR, amounts, whole) => {
    /* The first has no pay day, so the list counts it after the others. */
    const list = amounts.map((grossAmount, i) =>
      source(i + 1, { ...untaxed, name: `S${i}`, grossAmount, payDays: i ? [5] : [] }),
    );
    await open(list, 'ru', { EUR });
    await press(toggle());
    expect(drawn(get('income-net'))).toBe(whole);
    expect(rows()[1]).toEqual([whole, whole.slice(1)]);
  });

  it('never shows more net than gross for a part of a cent', async () => {
    await open([source(1, { ...untaxed, grossAmount: '0.005' })]);
    useDisplayCurrency().set('USD');
    await flushPromises();
    await press(toggle());
    expect(rows().slice(0, 2)).toEqual([
      ['+$0,12', '$0,12'],
      ['+$0,01', '$0,01'],
    ]);
    expect(drawn(get('income-net'))).toBe('+$0,01');
  });

  it('warns of every old rate the sum together adds, of the same day as well', async () => {
    const own = source(1, { grossAmount: '4200', currency: 'EUR' });
    const outside = source(5, { ...beside, grossAmount: '89000', currency: 'RUB' });
    await open([own, outside], 'ru', { EUR: '1.16', RUB: '0.0125' });
    useDisplayCurrency().set('USD');
    await flushPromises();
    await press(toggle());
    expect(words(get('income-rate-note'))).toContain('EUR');
    const warned = () =>
      [...get('income-table').querySelectorAll('[data-stale]')].map((note) => words(note));
    expect(warned()).toEqual([]);
    await press(who('together')!);
    expect(warned()).toEqual([expect.stringContaining('RUB')]);
    expect(warned()[0]).not.toContain('EUR');
  });

  it('has no choice of whose income it is while there is nothing outside the plan', async () => {
    const past = { ...beside, activeFrom: '2020-01-01', activeTo: '2021-01-01' };
    const later = { ...beside, activeFrom: '2099-01-01' };
    await open([sourceDto, source(5, past), source(6, later)]);
    await press(toggle());
    expect(get('income-table').querySelector('[role="radiogroup"]')).toBeNull();
    expect(words(get('income-table'))).not.toMatch(/вне плана|вместе/i);
    expect(rows()[1]).toEqual(['+€659,48', '€862,07']);
  });

  it('changes nothing but the table by the choice, and says how much is outside the plan', async () => {
    stillClock();
    await open([
      sourceDto,
      source(5, { ...beside, ...untaxed, grossAmount: '400', currency: 'EUR' }),
    ]);
    const closed = around();
    await press(toggle());
    expect(around()).toBe(closed);
    expect(who('own')!.getAttribute('aria-checked')).toBe('true');
    const own = rows();
    expect(own[1]).toEqual(['+€659,48', '€862,07']);
    expect(find('income-table-outside')).toBeNull();

    await press(who('together')!);
    expect(around()).toBe(closed);
    // 659.4827… + 400 and 862.0689… + 400
    expect(rows()).toEqual([
      ['€12713,79', '€15144,83'],
      ['€1059,48', '€1262,07'],
      ['€48,90', '€58,25'],
      ['€6,11', '€7,28'],
    ]);
    expect(words(get('income-table'))).not.toContain('в плане');
    expect(drawn(get('income-table-outside'))).toBe('+€400,00');
    expect(words(get('income-table-outside'))).toMatch(/вне плана/i);

    await press(who('own')!);
    expect(rows()).toEqual(own);
  });

  it('colours only what is in the plan as income', async () => {
    await open([sourceDto, source(5, beside)]);
    await press(toggle());
    const inflow = () => get('income-table').querySelectorAll('td .text-inflow').length;
    const signs = () => get('income-table').querySelectorAll('td [data-slot="amount-sign"]').length;
    expect([inflow(), signs()]).toEqual([4, 4]);
    await press(who('together')!);
    expect([inflow(), signs()]).toEqual([0, 0]);
  });

  it.each([
    [{ taxRate: '0.15', commissionRate: '0.1' }, 'Налог и комиссия забирают', '€202,59'],
    [{ taxRate: '0.15', commissionRate: '0' }, 'Налог забирает', '€129,31'],
    [{ taxRate: '0', commissionRate: '0.1' }, 'Комиссия забирает', '€86,21'],
  ])('says what is taken (%o)', async (rates, said, amount) => {
    await open([{ ...sourceDto, ...rates }]);
    await press(toggle());
    expect(words(get('income-table-taken'))).toContain(said);
    expect(drawn(get('income-table-taken'))).toBe(amount);
  });

  it('says nothing of a tax nobody has set: the two columns are equal', async () => {
    await open([{ ...sourceDto, ...untaxed }]);
    await press(toggle());
    expect(find('income-table-taken')).toBeNull();
    for (const [net, gross] of rows()) expect(net).toBe(`+${gross}`);
    expect(words(get('income-table'))).not.toMatch(/не указан|не задан|нет курса/i);
  });

  it('gives no sum together without a rate, and names the currency', async () => {
    await open([sourceDto, source(5, { ...beside, currency: 'GEL' })]);
    await press(toggle());
    expect(get('income-table').querySelector('[role="radiogroup"]')).toBeNull();
    expect(words(get('income-table-no-rate'))).toMatch(/Вместе.*нет курса.*GEL/);
    expect(rows()[1]).toEqual(['+€659,48', '€862,07']);
  });

  it('names an own source without a rate as before, and counts nothing together then', async () => {
    const lost = source(5, { name: 'Lost', currency: 'GEL' });
    await open([sourceDto, lost, source(6, beside)]);
    expect(words(get('income-segment'))).toContain('Нет курса для: Lost');
    await press(toggle());
    expect(rows()[1]![0]).toBe(drawn(get('income-net')));
    expect(find('income-table-no-rate')).not.toBeNull();
  });

  it('counts itself again in another currency of the screen, and stays open', async () => {
    await open([sourceDto, source(5, beside)]);
    await press(toggle());
    await press(who('together')!);
    useDisplayCurrency().set('USD');
    await flushPromises();
    expect(rows()[1]).toEqual(['$1530,00', '$2000,00']);
    await press(who('own')!);
    expect(rows()[0]).toEqual(['+$9180,00', '$12000,00']);
  });

  it('remembers neither that it was open nor whose income it was', async () => {
    const router = await open([sourceDto, source(5, beside)]);
    await press(toggle());
    await press(who('together')!);
    await press(toggle());
    await press(toggle());
    expect(who('own')!.getAttribute('aria-checked')).toBe('true');

    await router.replace('/plan?tab=expenses');
    await flushPromises();
    await router.replace('/plan?tab=income');
    await flushPromises();
    expect(find('income-table')).toBeNull();
    expect(JSON.stringify({ ...localStorage })).not.toMatch(/income|together/i);
  });

  it('speaks English', async () => {
    await open([sourceDto, source(5, beside)], 'en');
    await press(toggle());
    const text = () => words(get('income-table'));
    for (const said of ['Year', 'Month', 'Working day', 'Hour', 'Net', 'Before tax'])
      expect(text()).toContain(said);
    expect(text()).toContain('Tax and commission take');
    await press(who('together')!);
    expect(text()).toContain('outside the plan');
    expect(document.body.textContent).not.toMatch(/incomeTable\./);
  });
});
